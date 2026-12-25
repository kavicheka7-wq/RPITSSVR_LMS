<?php
// app/Http/Controllers/Api/TeacherController.php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Assignment;
use App\Models\AssignmentSubmission;
use App\Models\Attendance;
use App\Models\Course;
use App\Models\Enrollment;
use App\Models\Grade;
use App\Models\Lesson;
use App\Models\LessonFile;
use App\Models\Question;
use App\Models\QuestionOption;
use App\Models\Quiz;
use App\Models\QuizAttempt;
use App\Models\Student;
use App\Models\Teacher;
use App\Models\User;
use App\Models\Video;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class TeacherController extends Controller
{
    /**
     * ✅ រក្សាទុកកំណត់ត្រាគ្រូក្នុង Request Memory ដើម្បីកុំឱ្យរត់ Query ស្ទួនៗក្នុង Request តែមួយ
     */
    private ?Teacher $cachedTeacher = null;
    private bool $teacherResolved = false;
    private static array $columnCache = [];
    private static bool $assignmentSchemaChecked = false;
    private static bool $questionSchemaChecked = false;
    private static bool $gradeSchemaChecked = false;

    /**
     * ✅ ឆែកជួរឈរ Database តាម Cache ២៤ ម៉ោង (មិនរត់ Query ឆែក Schema គ្រប់ Request ទេ)
     */
    private function hasColumnCached(string $table, string $column): bool
    {
        $key = "{$table}.{$column}";
        if (array_key_exists($key, self::$columnCache)) {
            return self::$columnCache[$key];
        }

        self::$columnCache[$key] = Cache::remember("lms_col_exists_v1_{$table}_{$column}", 86400, function () use ($table, $column) {
            try {
                return Schema::hasColumn($table, $column);
            } catch (\Throwable $e) {
                return false;
            }
        });

        return self::$columnCache[$key];
    }

    /**
     * ✅ ពិនិត្យ និងបង្កើតជួរឈរឯកសារភ្ជាប់កិច្ចការតែ ១ ដងគត់
     */
    private function ensureAssignmentFileSchemaOnce(): void
    {
        if (self::$assignmentSchemaChecked) {
            return;
        }

        Cache::rememberForever('lms_assignments_file_schema_ready_v1', function () {
            try {
                if (!Schema::hasColumn('assignments', 'file_path')) {
                    DB::statement('ALTER TABLE assignments ADD COLUMN file_path VARCHAR(500) NULL');
                    Cache::forget('lms_col_exists_v1_assignments_file_path');
                    unset(self::$columnCache['assignments.file_path']);
                }
                if (!Schema::hasColumn('assignments', 'original_filename')) {
                    DB::statement('ALTER TABLE assignments ADD COLUMN original_filename VARCHAR(255) NULL');
                    Cache::forget('lms_col_exists_v1_assignments_original_filename');
                    unset(self::$columnCache['assignments.original_filename']);
                }
                if (!Schema::hasColumn('assignments', 'file_data')) {
                    DB::statement('ALTER TABLE assignments ADD COLUMN file_data LONGTEXT NULL');
                    Cache::forget('lms_col_exists_v1_assignments_file_data');
                    unset(self::$columnCache['assignments.file_data']);
                }
            } catch (\Throwable $e) {
            }
            return true;
        });

        self::$assignmentSchemaChecked = true;
    }

    /**
     * ✅ ធានាថាតារាង questions គាំទ្រប្រភេទ 'Essay' តែ ១ ដងគត់ (ហៅមុន DB::transaction ការពារ implicit commit)
     */
    private function ensureQuestionTypeSupportsEssayOnce(): void
    {
        if (self::$questionSchemaChecked) {
            return;
        }

        Cache::rememberForever('lms_question_type_varchar_ready_v1', function () {
            try {
                if (Schema::hasTable('questions') && Schema::hasColumn('questions', 'question_type')) {
                    DB::statement("ALTER TABLE questions MODIFY COLUMN question_type VARCHAR(50) NOT NULL DEFAULT 'MCQ'");
                }
            } catch (\Throwable $e) {
            }
            return true;
        });

        self::$questionSchemaChecked = true;
    }

    /**
     * ✅ ធានាថាតារាង grades មានជួរឈរ exam_score (35%) តែ ១ ដងគត់ (ហៅមុន DB::transaction)
     */
    private function ensureGradeExamScoreColumnOnce(): void
    {
        if (self::$gradeSchemaChecked) {
            return;
        }

        Cache::rememberForever('lms_grades_exam_score_col_ready_v1', function () {
            try {
                if (Schema::hasTable('grades') && !Schema::hasColumn('grades', 'exam_score')) {
                    DB::statement('ALTER TABLE grades ADD COLUMN exam_score DECIMAL(8,2) NULL');
                    Cache::forget('lms_col_exists_v1_grades_exam_score');
                    unset(self::$columnCache['grades.exam_score']);
                }
            } catch (\Throwable $e) {
            }
            return true;
        });

        self::$gradeSchemaChecked = true;
    }

    private function resolveCurrentTeacher(): ?Teacher
    {
        $user = auth()->user();
        if (!$user) {
            return null;
        }

        if ($this->teacherResolved) {
            return $this->cachedTeacher;
        }

        if ($user->relationLoaded('teacher') && $user->teacher) {
            $this->cachedTeacher = $user->teacher;
            $this->teacherResolved = true;
            return $this->cachedTeacher;
        }

        $teacher = Teacher::where('user_id', $user->id)->first();
        if (!$teacher && !empty($user->email)) {
            $teacher = Teacher::whereRaw('LOWER(TRIM(email)) = ?', [strtolower(trim($user->email))])->first();
            if ($teacher && empty($teacher->user_id)) {
                try {
                    DB::table('teachers')->where('id', $teacher->id)->update(['user_id' => $user->id]);
                    $teacher->user_id = $user->id;
                } catch (\Throwable $e) {
                }
            }
        }

        $this->cachedTeacher = $teacher;
        $this->teacherResolved = true;

        return $this->cachedTeacher;
    }

    /**
     * ✅ HELPER: សម្អាត Cache របស់ផ្ទាំងគ្រូបង្រៀនភ្លាមៗនៅពេលមានការផ្លាស់ប្ដូរទិន្នន័យ
     */
    private function clearTeacherDashboardCache(): void
    {
        $uid = auth()->id();
        if ($uid) {
            Cache::forget("teacher_dashboard_v2_{$uid}");
        }
    }

    /**
     * ✅ HELPER: ធានាថាតារាង attendances គាំទ្រស្ថានភាព 'Permission' (ច្បាប់) ១០០% ទោះបីជា Database ចាស់ប្រើ ENUM ក៏ដោយ
     */
    private function ensureAttendanceStatusSupportsPermission(): void
    {
        Cache::rememberForever('lms_attendance_status_varchar_ready_v1', function () {
            try {
                if (Schema::hasTable('attendances') && Schema::hasColumn('attendances', 'status')) {
                    DB::statement("ALTER TABLE attendances MODIFY COLUMN status VARCHAR(50) NOT NULL DEFAULT 'Present'");
                }
            } catch (\Throwable $e) {
            }
            return true;
        });
    }

    /**
     * ✅ HELPER: រៀបចំទម្រង់ពាក្យ Status ឱ្យត្រឹមត្រូវ (Present, Absent, Permission, Late)
     */
    private function normalizeAttendanceStatusValue($rawStatus): string
    {
        $s = strtolower(trim((string) $rawStatus));
        if ($s === 'permission' || $s === 'excused' || $s === 'leave' || $s === 'ច្បាប់') {
            return 'Permission';
        }
        if ($s === 'absent' || $s === 'អវត្តមាន') {
            return 'Absent';
        }
        if ($s === 'late' || $s === 'យឺត' || $s === 'មកយឺត') {
            return 'Late';
        }
        return 'Present';
    }

    // --- Dashboard ---
    public function dashboard()
    {
        $userId = auth()->id() ?? 0;
        $cacheKey = "teacher_dashboard_v2_{$userId}";

        $payload = Cache::remember($cacheKey, 5, function () {
            $teacherIds = $this->getTeacherCourseIds();

            $courses = Course::whereIn('teacher_id', $teacherIds)
                ->with(['department'])
                ->withCount(['enrollments as students_count', 'lessons', 'assignments', 'quizzes'])
                ->get();

            $courseIds = $courses->pluck('id')->toArray();

            if (empty($courseIds)) {
                return [
                    'stats' => [
                        'total_courses' => 0,
                        'total_students' => 0,
                        'total_lessons' => 0,
                        'total_assignments' => 0,
                        'total_quizzes' => 0,
                        'pending_assignments' => 0,
                        'pending_submissions' => 0,
                        'present_today' => 0,
                        'absent_today' => 0,
                        'avg_attendance_rate' => 100,
                        'grade_data' => [],
                    ],
                    'courses' => [],
                    'recent_activities' => [],
                ];
            }

            $totalStudents = Enrollment::whereIn('course_id', $courseIds)
                ->where(function ($q) {
                    $q->whereNull('status')
                      ->orWhere('status', 'active')
                      ->orWhere('status', '');
                })
                ->distinct('student_id')
                ->count('student_id');

            $totalLessons = (int) $courses->sum('lessons_count');
            $totalAssignments = (int) $courses->sum('assignments_count');
            $totalQuizzes = (int) $courses->sum('quizzes_count');

            $pendingAssignments = AssignmentSubmission::whereHas('assignment', function ($q) use ($courseIds) {
                $q->whereIn('course_id', $courseIds);
            })->whereNull('score')->count();

            $todayStr = now('Asia/Phnom_Penh')->toDateString();

            $attendanceStats = Attendance::whereIn('course_id', $courseIds)
                ->selectRaw("
                    COUNT(*) as total_records,
                    SUM(CASE WHEN LOWER(status) = 'present' THEN 1 ELSE 0 END) as total_present,
                    SUM(CASE WHEN LOWER(status) = 'late' THEN 1 ELSE 0 END) as total_late,
                    SUM(CASE WHEN LOWER(status) = 'permission' THEN 1 ELSE 0 END) as total_permission,
                    SUM(CASE WHEN DATE(attendance_date) = ? AND LOWER(status) IN ('present', 'late') THEN 1 ELSE 0 END) as present_today,
                    SUM(CASE WHEN DATE(attendance_date) = ? AND LOWER(status) = 'absent' THEN 1 ELSE 0 END) as absent_today
                ", [$todayStr, $todayStr])
                ->first();

            $totalAttRecords = (int) ($attendanceStats->total_records ?? 0);
            $effectiveAttended = (int) ($attendanceStats->total_present ?? 0)
                + (int) ($attendanceStats->total_late ?? 0)
                + ((int) ($attendanceStats->total_permission ?? 0) * 0.5);

            $avgAttendanceRate = $totalAttRecords > 0
                ? min(100, round(($effectiveAttended / $totalAttRecords) * 100, 1))
                : 100;

            $gradeSummary = Grade::whereIn('course_id', $courseIds)
                ->selectRaw("
                    SUM(CASE WHEN final_score >= 50 AND UPPER(TRIM(COALESCE(grade_letter, ''))) != 'F' THEN 1 ELSE 0 END) as passed_count,
                    SUM(CASE WHEN final_score < 50 OR UPPER(TRIM(COALESCE(grade_letter, ''))) = 'F' THEN 1 ELSE 0 END) as failed_count
                ")
                ->first();

            $gradeData = [
                ['grade' => 'PASSED', 'students' => (int) ($gradeSummary->passed_count ?? 0)],
                ['grade' => 'FAILED', 'students' => (int) ($gradeSummary->failed_count ?? 0)],
            ];

            $stats = [
                'total_courses' => $courses->count(),
                'total_students' => (int) $totalStudents,
                'total_lessons' => $totalLessons,
                'total_assignments' => $totalAssignments,
                'total_quizzes' => $totalQuizzes,
                'pending_assignments' => (int) $pendingAssignments,
                'pending_submissions' => (int) $pendingAssignments,
                'present_today' => (int) ($attendanceStats->present_today ?? 0),
                'absent_today' => (int) ($attendanceStats->absent_today ?? 0),
                'avg_attendance_rate' => $avgAttendanceRate,
                'grade_data' => $gradeData,
            ];

            $rawRecent = AssignmentSubmission::select([
                'id', 'assignment_id', 'student_id', 'score', 'submitted_at', 'created_at',
            ])
                ->whereHas('assignment', function ($q) use ($courseIds) {
                    $q->whereIn('course_id', $courseIds);
                })
                ->whereNull('score')
                ->with([
                    'student:id,first_name,last_name,email',
                    'assignment:id,title,course_id',
                    'assignment.course:id,course_name',
                ])
                ->orderBy('created_at', 'desc')
                ->take(6)
                ->get();

            $recentStudentIds = $rawRecent->pluck('student_id')->filter()->unique()->all();
            $studentProfiles = !empty($recentStudentIds)
                ? Student::whereIn('user_id', $recentStudentIds)
                    ->select('id', 'user_id', 'student_code')
                    ->get()
                    ->keyBy('user_id')
                : collect();

            $recentSubmissions = $rawRecent->map(function ($sub) use ($studentProfiles) {
                $stuProfile = $studentProfiles->get($sub->student_id);
                $submittedDate = $sub->submitted_at ?? $sub->created_at;
                $dateStr = $submittedDate ? substr((string) $submittedDate, 0, 10) : null;

                return [
                    'id' => $sub->id,
                    'student_id' => $sub->student_id,
                    'student_name' => $sub->student
                        ? trim(($sub->student->first_name ?? '') . ' ' . ($sub->student->last_name ?? ''))
                        : 'សិស្ស',
                    'student_code' => $stuProfile?->student_code ?? null,
                    'assignment_title' => $sub->assignment?->title ?? 'កិច្ចការ',
                    'course_name' => $sub->assignment?->course?->course_name ?? null,
                    'submitted_at' => $dateStr,
                ];
            });

            return [
                'stats' => $stats,
                'courses' => $courses,
                'recent_activities' => $recentSubmissions,
            ];
        });

        return response()->json($payload);
    }

    // ============================================
    // PROFILE MANAGEMENT
    // ============================================
    public function getProfile()
    {
        $user = auth()->user();
        $teacher = Teacher::where('user_id', $user->id)
            ->with(['department', 'role'])
            ->first();

        if (!$teacher) {
            return response()->json([
                'message' => 'Teacher profile not found',
            ], 404);
        }

        if (empty($teacher->profile_image) && !empty($user->profile_image)) {
            $teacher->profile_image = $user->profile_image;
        }

        return response()->json([
            'user' => $user,
            'teacher' => $teacher,
            'profile_image' => $teacher->profile_image_url ?? $teacher->profile_image,
        ]);
    }

    public function updateProfileImage(Request $request)
    {
        $request->validate([
            'profile_image' => 'required|image|mimes:jpeg,png,jpg,gif,svg,webp|max:5120',
        ]);

        $user = auth()->user();
        $teacher = Teacher::where('user_id', $user->id)->first();

        if (!$teacher) {
            return response()->json([
                'message' => 'Teacher profile not found',
            ], 404);
        }

        try {
            if (
                $teacher->profile_image &&
                !str_starts_with($teacher->profile_image, 'data:') &&
                !str_starts_with($teacher->profile_image, 'http')
            ) {
                $oldPath = preg_replace('/^\/?storage\//', '', $teacher->profile_image);
                if ($oldPath && Storage::disk('public')->exists($oldPath)) {
                    Storage::disk('public')->delete($oldPath);
                }
            }

            $image = $request->file('profile_image');
            $mime = $image->getMimeType() ?: 'image/jpeg';
            $dataUri = 'data:' . $mime . ';base64,' . base64_encode(file_get_contents($image->getRealPath()));

            DB::transaction(function () use ($user, $teacher, $dataUri) {
                $user->update(['profile_image' => $dataUri]);
                $teacher->update(['profile_image' => $dataUri]);
            });

            Cache::forget('admin_dashboard_stats');
            Cache::forget('admin_overview_report');
            Cache::forget('lms_auth_user_payload_' . $user->id);
            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => 'Profile image updated successfully',
                'profile_image' => $dataUri,
                'teacher' => $teacher->fresh(),
            ]);
        } catch (\Throwable $e) {
            return response()->json([
                'message' => 'Failed to upload image',
                'error' => $e->getMessage(),
            ], 500);
        }
    }

    public function updateProfile(Request $request)
    {
        $user = auth()->user();
        $teacher = Teacher::where('user_id', $user->id)->first();

        if (!$teacher) {
            return response()->json([
                'message' => 'Teacher profile not found',
            ], 404);
        }

        $validated = $request->validate([
            'first_name' => 'sometimes|string|max:255',
            'last_name' => 'sometimes|string|max:255',
            'email' => [
                'sometimes',
                'email',
                Rule::unique('users', 'email')->ignore($user->id),
                Rule::unique('teachers', 'email')->ignore($teacher->id),
            ],
            'phone' => 'nullable|string|max:20',
            'gender' => 'nullable|in:Male,Female,Other',
            'date_of_birth' => 'nullable|date',
            'specialization' => 'nullable|string|max:255',
        ]);

        DB::transaction(function () use ($validated, $user, $teacher) {
            $user->update([
                'first_name' => isset($validated['first_name']) ? trim($validated['first_name']) : $user->first_name,
                'last_name' => isset($validated['last_name']) ? trim($validated['last_name']) : $user->last_name,
                'email' => isset($validated['email']) ? strtolower(trim($validated['email'])) : $user->email,
                'phone' => array_key_exists('phone', $validated) ? $validated['phone'] : $user->phone,
                'gender' => array_key_exists('gender', $validated) ? $validated['gender'] : $user->gender,
            ]);

            $teacher->update([
                'first_name' => isset($validated['first_name']) ? trim($validated['first_name']) : $teacher->first_name,
                'last_name' => isset($validated['last_name']) ? trim($validated['last_name']) : $teacher->last_name,
                'email' => isset($validated['email']) ? strtolower(trim($validated['email'])) : $teacher->email,
                'phone' => array_key_exists('phone', $validated) ? $validated['phone'] : $teacher->phone,
                'gender' => array_key_exists('gender', $validated) ? $validated['gender'] : $teacher->gender,
                'date_of_birth' => array_key_exists('date_of_birth', $validated) ? $validated['date_of_birth'] : $teacher->date_of_birth,
                'specialization' => array_key_exists('specialization', $validated) ? $validated['specialization'] : $teacher->specialization,
            ]);
        });

        Cache::forget('admin_dashboard_stats');
        Cache::forget('admin_overview_report');
        Cache::forget('lms_auth_user_payload_' . $user->id);
        $this->clearTeacherDashboardCache();

        return response()->json([
            'message' => 'Profile updated successfully',
            'user' => $user->fresh(),
            'teacher' => $teacher->fresh(),
            'profile_image' => $teacher->profile_image_url ?? $teacher->profile_image,
        ]);
    }

    private function getTeacherId()
    {
        $user = auth()->user();
        $teacher = $this->resolveCurrentTeacher();

        try {
            $relatedModel = (new Course())->teacher()->getRelated();
            if ($relatedModel instanceof User) {
                return (int) ($user?->id ?? $teacher?->user_id);
            }
            if ($relatedModel instanceof Teacher && $teacher) {
                return (int) $teacher->id;
            }
        } catch (\Throwable $e) {
        }

        if ($teacher) {
            return $teacher->id;
        }
        return auth()->id();
    }

    private function getTeacherCourseIds()
    {
        $user = auth()->user();
        $teacher = $this->resolveCurrentTeacher();

        return array_values(array_unique(array_filter([
            $teacher ? (int) $teacher->id : null,
            ($teacher && $teacher->user_id) ? (int) $teacher->user_id : null,
            $user ? (int) $user->id : null,
        ])));
    }

    private function teacherCourseQuery()
    {
        return Course::whereIn('teacher_id', $this->getTeacherCourseIds());
    }

    private function findAuthorizedCourse($courseId): Course
    {
        $course = $this->teacherCourseQuery()->find($courseId);
        if ($course) {
            return $course;
        }

        $teacher = $this->resolveCurrentTeacher();
        $fallback = Course::findOrFail($courseId);
        if ($teacher && $teacher->department_id && (int) $fallback->department_id === (int) $teacher->department_id) {
            return $fallback;
        }

        return $this->teacherCourseQuery()->findOrFail($courseId);
    }

    private function resolveStudentProfile($userOrId)
    {
        $uid = is_object($userOrId) ? $userOrId->id : $userOrId;
        if (!$uid) {
            return null;
        }

        return Student::where('user_id', $uid)
            ->orWhere('id', $uid)
            ->first();
    }

    // --- Classroom Management ---
    public function getMyCourses()
    {
        $courses = $this->teacherCourseQuery()
            ->with(['department'])
            ->withCount(['enrollments as students_count', 'lessons', 'assignments', 'quizzes'])
            ->get();

        return response()->json($courses);
    }

    public function createCourse(Request $request)
    {
        try {
            $validated = $request->validate([
                'course_code' => 'required|string|max:50|unique:courses,course_code',
                'course_name' => 'required|string|max:255',
                'credit' => 'required|integer|min:1|max:6',
                'description' => 'nullable|string',
                'department_id' => 'required|exists:departments,id',
            ]);

            $validated['course_code'] = trim($validated['course_code']);
            $validated['course_name'] = trim($validated['course_name']);
            $validated['teacher_id'] = $this->getTeacherId();

            $course = DB::transaction(function () use ($validated) {
                return Course::create($validated);
            });

            Cache::forget('admin_dashboard_stats');
            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => 'បានបង្កើតមុខវិជ្ជាដោយជោគជ័យ',
                'data' => $course->load(['department', 'teacher']),
            ], 201);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Throwable $e) {
            Log::error('Teacher Course store error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការបង្កើតមុខវិជ្ជា: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function updateCourse(Request $request, $id)
    {
        try {
            $course = $this->findAuthorizedCourse($id);

            $validated = $request->validate([
                'course_code' => [
                    'required',
                    'string',
                    'max:50',
                    Rule::unique('courses', 'course_code')->ignore($course->id),
                ],
                'course_name' => 'required|string|max:255',
                'credit' => 'required|integer|min:1|max:6',
                'description' => 'nullable|string',
                'department_id' => 'required|exists:departments,id',
            ]);

            $validated['course_code'] = trim($validated['course_code']);
            $validated['course_name'] = trim($validated['course_name']);

            $course->update($validated);

            Cache::forget('admin_dashboard_stats');
            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => 'បានកែប្រែមុខវិជ្ជាដោយជោគជ័យ',
                'data' => $course->fresh(['department', 'teacher']),
            ]);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Throwable $e) {
            Log::error('Teacher Course update error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការកែប្រែមុខវិជ្ជា: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function deleteCourse($id)
    {
        try {
            $course = $this->findAuthorizedCourse($id);

            if ($course->enrollments()->exists()) {
                return response()->json([
                    'message' => 'មិនអាចលុបមុខវិជ្ជាដែលមានសិស្សចុះឈ្មោះរៀនបានទេ',
                ], 400);
            }

            $courseName = $course->course_name;
            $course->delete();

            Cache::forget('admin_dashboard_stats');
            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => "បានលុបមុខវិជ្ជា '{$courseName}' ដោយជោគជ័យ",
            ]);
        } catch (\Throwable $e) {
            Log::error('Teacher Course delete error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការលុបមុខវិជ្ជា',
            ], 500);
        }
    }

    // --- Student Management ---
   public function getCourseStudents($courseId)
    {
        try {
            $course = $this->findAuthorizedCourse($courseId);

            $students = $course->students()
                ->where(function ($q) {
                    $q->whereNull('enrollments.status')
                      ->orWhere('enrollments.status', '')
                      ->orWhereNotIn(DB::raw('LOWER(TRIM(enrollments.status))'), [
                          'inactive', 'dropped', 'cancelled', 'canceled', 'withdrawn', 'rejected',
                      ]);
                })
                ->get();

            if ($students->isNotEmpty()) {
                $userIds = $students->pluck('id')->filter()->unique()->all();
                $profiles = Student::whereIn('user_id', $userIds)
                    ->orWhereIn('id', $userIds)
                    ->get();
                $byUserId = $profiles->whereNotNull('user_id')->keyBy('user_id');
                $byId = $profiles->keyBy('id');

                $students->each(function ($stu) use ($byUserId, $byId) {
                    $prof = $byUserId->get($stu->id) ?? $byId->get($stu->id);
                    if ($prof) {
                        $stu->student_code = $stu->student_code ?: $prof->student_code;
                        $stu->batch_year = $stu->batch_year ?: $prof->batch_year;
                        $stu->study_shift = $stu->study_shift ?: ($prof->study_shift ?? 'Monday-Friday');
                        $stu->gender = $stu->gender ?: $prof->gender;
                        $stu->phone = $stu->phone ?: $prof->phone;
                        $stu->profile_image = $stu->profile_image ?: $prof->profile_image;
                    }
                });
            }

            return response()->json($students);
        } catch (\Throwable $e) {
            Log::error('Teacher getCourseStudents error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកបញ្ជីសិស្សក្នុងមុខវិជ្ជា: ' . $e->getMessage(),
            ], 500);
        }
    }

    // --- Attendance Management ---
    public function getAttendance($courseId)
    {
        $this->findAuthorizedCourse($courseId);

        $attendance = Attendance::select([
            'id', 'course_id', 'student_id', 'attendance_date', 'status', 'late_time', 'created_at', 'updated_at',
        ])
            ->where('course_id', $courseId)
            ->orderBy('attendance_date', 'desc')
            ->get();

        return response()->json($attendance);
    }

    public function markAttendance(Request $request)
    {
        $validated = $request->validate([
            'course_id' => 'required|exists:courses,id',
            'student_id' => 'required|integer',
            'status' => 'required|string',
            'late_time' => 'nullable|string',
            'attendance_date' => 'required|date',
        ]);

        $this->findAuthorizedCourse($validated['course_id']);
        $this->ensureAttendanceStatusSupportsPermission();

        $normalizedStatus = $this->normalizeAttendanceStatusValue($validated['status']);
        $lateTime = ($normalizedStatus === 'Late' && !empty($validated['late_time']))
            ? substr(trim((string) $validated['late_time']), 0, 5)
            : null;

        $rawStudentId = (int) $validated['student_id'];
        $studentProfile = Student::where('id', $rawStudentId)->orWhere('user_id', $rawStudentId)->first();
        $resolvedUserId = ($studentProfile && !empty($studentProfile->user_id))
            ? (int) $studentProfile->user_id
            : $rawStudentId;

        $possibleIds = array_values(array_unique(array_filter([
            $rawStudentId,
            $resolvedUserId,
            $studentProfile ? (int) $studentProfile->id : null,
        ])));

        try {
            $existing = Attendance::where('course_id', $validated['course_id'])
                ->whereDate('attendance_date', $validated['attendance_date'])
                ->whereIn('student_id', $possibleIds)
                ->first();

            if ($existing) {
                $existing->update([
                    'student_id' => $resolvedUserId,
                    'status' => $normalizedStatus,
                    'late_time' => $lateTime,
                ]);
                $attendance = $existing;
            } else {
                $attendance = Attendance::create([
                    'student_id' => $resolvedUserId,
                    'course_id' => $validated['course_id'],
                    'attendance_date' => $validated['attendance_date'],
                    'status' => $normalizedStatus,
                    'late_time' => $lateTime,
                ]);
            }
        } catch (\Illuminate\Database\QueryException $qe) {
            DB::statement("ALTER TABLE attendances MODIFY COLUMN status VARCHAR(50) NOT NULL DEFAULT 'Present'");
            $attendance = Attendance::updateOrCreate(
                [
                    'student_id' => $resolvedUserId,
                    'course_id' => $validated['course_id'],
                    'attendance_date' => $validated['attendance_date'],
                ],
                [
                    'status' => $normalizedStatus,
                    'late_time' => $lateTime,
                ]
            );
        }

        Cache::forget('admin_overview_report');
        $this->clearTeacherDashboardCache();

        return response()->json([
            'attendance' => $attendance,
            'message' => 'Attendance marked successfully',
        ]);
    }

    public function bulkMarkAttendance(Request $request)
    {
        $validated = $request->validate([
            'course_id' => 'required|exists:courses,id',
            'attendance_date' => 'required|date',
            'attendance' => 'required|array',
            'attendance.*.student_id' => 'required|integer',
            'attendance.*.status' => 'required|string',
            'attendance.*.late_time' => 'nullable|string',
        ]);

        $this->findAuthorizedCourse($validated['course_id']);
        $this->ensureAttendanceStatusSupportsPermission();

        $rawIds = collect($validated['attendance'])
            ->pluck('student_id')
            ->filter()
            ->map(fn ($id) => (int) $id)
            ->unique()
            ->values()
            ->all();

        $matchedStudents = !empty($rawIds)
            ? Student::select('id', 'user_id')
                ->whereIn('id', $rawIds)
                ->orWhereIn('user_id', $rawIds)
                ->get()
            : collect();

        $studentsById = $matchedStudents->keyBy('id');
        $studentsByUserId = $matchedStudents->whereNotNull('user_id')->keyBy('user_id');

       $saveAttendanceBatch = function () use ($validated, $studentsById, $studentsByUserId) {
            DB::transaction(function () use ($validated, $studentsById, $studentsByUserId) {
                $existingByStudentId = Attendance::where('course_id', $validated['course_id'])
                    ->whereDate('attendance_date', $validated['attendance_date'])
                    ->get()
                    ->keyBy('student_id');

                foreach ($validated['attendance'] as $item) {
                    $rawId = (int) $item['student_id'];
                    $stuRecord = $studentsByUserId->get($rawId) ?? $studentsById->get($rawId);
                    $resolvedUserId = ($stuRecord && !empty($stuRecord->user_id))
                        ? (int) $stuRecord->user_id
                        : $rawId;

                    $possibleIds = array_values(array_unique(array_filter([
                        $resolvedUserId,
                        $rawId,
                        $stuRecord ? (int) $stuRecord->id : null,
                    ])));

                    $normalizedStatus = $this->normalizeAttendanceStatusValue($item['status'] ?? 'Present');
                    $lateTime = ($normalizedStatus === 'Late' && !empty($item['late_time']))
                        ? substr(trim((string) $item['late_time']), 0, 5)
                        : null;

                    $existing = null;
                    foreach ($possibleIds as $pid) {
                        if ($existingByStudentId->has($pid)) {
                            $existing = $existingByStudentId->get($pid);
                            break;
                        }
                    }

                    if ($existing) {
                        $existing->update([
                            'student_id' => $resolvedUserId,
                            'status' => $normalizedStatus,
                            'late_time' => $lateTime,
                        ]);
                        $existingByStudentId->put($resolvedUserId, $existing);
                    } else {
                        $created = Attendance::create([
                            'student_id' => $resolvedUserId,
                            'course_id' => $validated['course_id'],
                            'attendance_date' => $validated['attendance_date'],
                            'status' => $normalizedStatus,
                            'late_time' => $lateTime,
                        ]);
                        $existingByStudentId->put($resolvedUserId, $created);
                    }
                }
            });
        };

        try {
            $saveAttendanceBatch();
        } catch (\Illuminate\Database\QueryException $qe) {
            DB::statement("ALTER TABLE attendances MODIFY COLUMN status VARCHAR(50) NOT NULL DEFAULT 'Present'");
            $saveAttendanceBatch();
        }

        Cache::forget('admin_overview_report');
        $this->clearTeacherDashboardCache();

        return response()->json([
            'message' => 'Attendance marked successfully',
        ]);
    }

   // --- Score Management ---
    public function getScores($courseId)
    {
        try {
            $course = $this->findAuthorizedCourse($courseId);
            $this->ensureGradeExamScoreColumnOnce();

            $students = $course->students()
                ->select('users.id', 'users.first_name', 'users.last_name', 'users.email', 'users.gender')
                ->where(function ($q) {
                    $q->whereNull('enrollments.status')
                      ->orWhere('enrollments.status', '')
                      ->orWhereNotIn(DB::raw('LOWER(TRIM(enrollments.status))'), [
                          'inactive', 'dropped', 'cancelled', 'canceled', 'withdrawn', 'rejected',
                      ]);
                })
                ->get();

            if ($students->isEmpty()) {
                $students = $course->students()
                    ->select('users.id', 'users.first_name', 'users.last_name', 'users.email', 'users.gender')
                    ->get();
            }

            $assignments = Assignment::select('id', 'course_id', 'total_score')
                ->where('course_id', $courseId)
                ->get();
            $quizzes = Quiz::select('id', 'course_id', 'total_mark')
                ->where('course_id', $courseId)
                ->get();
            $assignmentIds = $assignments->pluck('id');
            $quizIds = $quizzes->pluck('id');

            if ($students->isEmpty()) {
                $rawEnrolledIds = Enrollment::where('course_id', $courseId)->pluck('student_id');
                if ($rawEnrolledIds->isNotEmpty()) {
                    $userIdsFromStudents = Student::whereIn('id', $rawEnrolledIds)
                        ->orWhereIn('user_id', $rawEnrolledIds)
                        ->pluck('user_id')
                        ->filter();
                    if ($userIdsFromStudents->isNotEmpty()) {
                        $students = User::select('id', 'first_name', 'last_name', 'email', 'gender')
                            ->whereIn('id', $userIdsFromStudents)
                            ->get();
                    }
                }
            }

            $grades = Grade::where('course_id', $courseId)->get()->keyBy('student_id');

            $allSubmissions = $assignmentIds->isNotEmpty()
                ? AssignmentSubmission::select('id', 'assignment_id', 'student_id', 'score')
                    ->whereIn('assignment_id', $assignmentIds)
                    ->whereNotNull('score')
                    ->get()
                    ->groupBy('student_id')
                : collect();

            $allAttempts = $quizIds->isNotEmpty()
                ? QuizAttempt::select('id', 'quiz_id', 'student_id', 'score')
                    ->whereIn('quiz_id', $quizIds)
                    ->whereNotNull('score')
                    ->get()
                    ->groupBy('student_id')
                : collect();

            $userIds = $students->pluck('id')->toArray();
            $profiles = !empty($userIds)
                ? Student::select('id', 'user_id', 'student_code', 'first_name', 'last_name', 'email', 'gender', 'batch_year', 'study_shift')
                    ->whereIn('user_id', $userIds)
                    ->orWhereIn('id', $userIds)
                    ->get()
                : collect();

            $studentProfilesByUserId = $profiles->whereNotNull('user_id')->keyBy('user_id');
            $studentProfilesById = $profiles->keyBy('id');

            $result = $students->map(function ($student) use (
                $grades,
                $courseId,
                $assignments,
                $quizzes,
                $allSubmissions,
                $allAttempts,
                $studentProfilesByUserId,
                $studentProfilesById
            ) {
                $grade = $grades->get($student->id);

                // ✅ គិតពិន្ទុកិច្ចការស្វ័យប្រវត្តិតាម assignment_id (យកពិន្ទុខ្ពស់បំផុត មិនបូកស្ទួន)
                $autoAssignmentScore = null;
                $studentSubmissions = $allSubmissions->get($student->id, collect());
                if ($studentSubmissions->count() > 0 && $assignments->count() > 0) {
                    $subsByAssign = $studentSubmissions->groupBy('assignment_id');
                    $totalEarned = 0;
                    $totalMax = 0;
                    foreach ($assignments as $assign) {
                        $subsForAssign = $subsByAssign->get($assign->id, collect());
                        if ($subsForAssign->isNotEmpty()) {
                            $maxScore = (float) ($assign->total_score ?? 20);
                            if ($maxScore > 0) {
                                $totalEarned += (float) $subsForAssign->max('score');
                                $totalMax += $maxScore;
                            }
                        }
                    }
                    if ($totalMax > 0) {
                        $autoAssignmentScore = round(($totalEarned / $totalMax) * 100, 2);
                    }
                }

                $autoQuizScore = null;
                $studentAttempts = $allAttempts->get($student->id, collect());
                if ($studentAttempts->count() > 0 && $quizzes->count() > 0) {
                    $totalEarned = 0;
                    $totalMax = 0;
                    foreach ($quizzes as $quiz) {
                        $attemptsForQuiz = $studentAttempts->where('quiz_id', $quiz->id);
                        if ($attemptsForQuiz->count() > 0) {
                            $bestAttemptScore = (float) $attemptsForQuiz->max('score');
                            $maxMark = (float) ($quiz->total_mark ?? 20);
                            if ($maxMark > 0) {
                                $totalEarned += $bestAttemptScore;
                                $totalMax += $maxMark;
                            }
                        }
                    }
                    if ($totalMax > 0) {
                        $autoQuizScore = round(($totalEarned / $totalMax) * 100, 2);
                    }
                }

                $assignScore = $grade && $grade->assignment_score !== null ? $grade->assignment_score : $autoAssignmentScore;
                $quizScore = $grade && $grade->quiz_score !== null ? $grade->quiz_score : $autoQuizScore;
                $midtermScore = $grade && $grade->midterm_score !== null ? $grade->midterm_score : null;
                $examScore = $grade && isset($grade->exam_score) && $grade->exam_score !== null ? $grade->exam_score : null;
                $finalScore = $grade && $grade->final_score !== null ? $grade->final_score : null;
                $gradeLetter = $grade && $grade->grade_letter ? $grade->grade_letter : null;

                $studentProfile = $studentProfilesByUserId->get($student->id) ?? $studentProfilesById->get($student->id);
                $studentCode = $studentProfile && $studentProfile->student_code
                    ? $studentProfile->student_code
                    : ('STU' . str_pad((string) $student->id, 3, '0', STR_PAD_LEFT));

                $studentFirstName = $student->first_name ?: ($studentProfile ? $studentProfile->first_name : '');
                $studentLastName = $student->last_name ?: ($studentProfile ? $studentProfile->last_name : '');
                $studentEmail = $student->email ?: ($studentProfile ? $studentProfile->email : '');
                $gender = $studentProfile ? $studentProfile->gender : ($student->gender ?? '');
                $batchYear = $studentProfile ? $studentProfile->batch_year : '';
                $studyShift = $studentProfile && $studentProfile->study_shift ? $studentProfile->study_shift : 'Monday-Friday';

                $fullName = trim($studentFirstName . ' ' . $studentLastName);
                if (empty($fullName)) {
                    $fullName = $studentEmail ?: ('Student #' . $student->id);
                }

                return [
                    'id' => $grade ? $grade->id : null,
                    'student_id' => $student->id,
                    'student_record_id' => $studentProfile ? $studentProfile->id : $student->id,
                    'student_code' => $studentCode,
                    'student_name' => $fullName,
                    'gender' => $gender,
                    'batch_year' => $batchYear,
                    'study_shift' => $studyShift,
                    'course_id' => (int) $courseId,
                    'student' => [
                        'id' => $student->id,
                        'user_id' => $student->id,
                        'name' => $fullName,
                        'first_name' => $studentFirstName,
                        'last_name' => $studentLastName,
                        'gender' => $gender,
                        'batch_year' => $batchYear,
                        'study_shift' => $studyShift,
                        'email' => $studentEmail,
                    ],
                    'assignment_score' => $assignScore,
                    'auto_assignment_score' => $autoAssignmentScore,
                    'quiz_score' => $quizScore,
                    'auto_quiz_score' => $autoQuizScore,
                    'midterm_score' => $midtermScore,
                    'exam_score' => $examScore,
                    'final_score' => $finalScore,
                    'grade_letter' => $gradeLetter,
                ];
            });

            return response()->json($result);
        } catch (\Throwable $e) {
            Log::error('Teacher getScores error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកពិន្ទុ: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function updateScores(Request $request)
    {
        try {
            $validated = $request->validate([
                'scores' => 'required|array|min:1',
                'scores.*.student_id' => 'required|integer',
                'scores.*.course_id' => 'required|exists:courses,id',
                'scores.*.assignment_score' => 'nullable|numeric|min:0|max:100',
                'scores.*.quiz_score' => 'nullable|numeric|min:0|max:100',
                'scores.*.midterm_score' => 'nullable|numeric|min:0|max:100',
                'scores.*.exam_score' => 'nullable|numeric|min:0|max:100',
                'scores.*.final_score' => 'nullable|numeric|min:0|max:100',
                'scores.*.grade_letter' => 'nullable|string|max:5',
            ]);

            $uniqueCourseIds = collect($validated['scores'])
                ->pluck('course_id')
                ->unique()
                ->values();

            foreach ($uniqueCourseIds as $cid) {
                $this->findAuthorizedCourse($cid);
            }

            $this->ensureGradeExamScoreColumnOnce();
            $hasExamScoreColumn = $this->hasColumnCached('grades', 'exam_score');
            $isExamScoreFillable = in_array('exam_score', (new Grade())->getFillable(), true);

            // ✅ បម្លែង student_id ឱ្យចំ users.id (ការពារករណីផ្ញើមកជា students.id)
            $rawStudentIds = collect($validated['scores'])
                ->pluck('student_id')
                ->map(fn ($id) => (int) $id)
                ->unique()
                ->values()
                ->all();

            $matchedStudents = !empty($rawStudentIds)
                ? Student::select('id', 'user_id')
                    ->whereIn('id', $rawStudentIds)
                    ->orWhereIn('user_id', $rawStudentIds)
                    ->get()
                : collect();

            $studentsById = $matchedStudents->keyBy('id');
            $studentsByUserId = $matchedStudents->whereNotNull('user_id')->keyBy('user_id');

            DB::transaction(function () use (
                $validated,
                $uniqueCourseIds,
                $hasExamScoreColumn,
                $isExamScoreFillable,
                $studentsById,
                $studentsByUserId
            ) {
                // ✅ ទាញពិន្ទុចាស់ទាំងអស់តែ ១ Query មុន Loop (កាត់បន្ថយ N+1 Queries ពាក់កណ្ដាល)
                $existingGrades = Grade::whereIn('course_id', $uniqueCourseIds->all())
                    ->get()
                    ->keyBy(fn ($g) => $g->course_id . '_' . $g->student_id);

                foreach ($validated['scores'] as $scoreData) {
                    $rawId = (int) $scoreData['student_id'];
                    $stuRecord = $studentsByUserId->get($rawId) ?? $studentsById->get($rawId);
                    $resolvedUserId = ($stuRecord && !empty($stuRecord->user_id))
                        ? (int) $stuRecord->user_id
                        : $rawId;

                    $courseId = (int) $scoreData['course_id'];
                    $updatePayload = [
                        'assignment_score' => $scoreData['assignment_score'] ?? null,
                        'quiz_score' => $scoreData['quiz_score'] ?? null,
                        'midterm_score' => $scoreData['midterm_score'] ?? null,
                        'final_score' => $scoreData['final_score'] ?? null,
                        'grade_letter' => $scoreData['grade_letter'] ?? null,
                    ];

                    $hasExamKey = $hasExamScoreColumn && array_key_exists('exam_score', $scoreData);
                    if ($hasExamKey && $isExamScoreFillable) {
                        $updatePayload['exam_score'] = $scoreData['exam_score'];
                    }

                    $mapKey = $courseId . '_' . $resolvedUserId;
                    $existing = $existingGrades->get($mapKey);

                    if ($existing) {
                        $existing->update($updatePayload);
                        $gradeRecord = $existing;
                    } else {
                        $gradeRecord = Grade::create(array_merge([
                            'student_id' => $resolvedUserId,
                            'course_id' => $courseId,
                        ], $updatePayload));
                        $existingGrades->put($mapKey, $gradeRecord);
                    }

                    // ✅ ធានាការរក្សាទុក exam_score ទោះបី Grade::$fillable មិនទាន់បានបន្ថែម 'exam_score' ក៏ដោយ
                    if ($hasExamKey && !$isExamScoreFillable) {
                        DB::table('grades')
                            ->where('id', $gradeRecord->id)
                            ->update(['exam_score' => $scoreData['exam_score']]);
                    }
                }
            });

            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => 'បានរក្សាទុកពិន្ទុដោយជោគជ័យ',
            ]);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យពិន្ទុដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Throwable $e) {
            Log::error('Teacher updateScores error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការរក្សាទុកពិន្ទុ: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function storeGrade(Request $request)
    {
        try {
            $validated = $request->validate([
                'student_id' => 'required|integer',
                'course_id' => 'required|exists:courses,id',
                'assignment_score' => 'nullable|numeric|min:0|max:100',
                'quiz_score' => 'nullable|numeric|min:0|max:100',
                'midterm_score' => 'nullable|numeric|min:0|max:100',
                'exam_score' => 'nullable|numeric|min:0|max:100',
                'final_score' => 'nullable|numeric|min:0|max:100',
                'grade_letter' => 'nullable|string|max:5',
            ]);

            $this->findAuthorizedCourse($validated['course_id']);
            $this->ensureGradeExamScoreColumnOnce();

            $rawStudentId = (int) $validated['student_id'];
            $studentProfile = Student::select('id', 'user_id')
                ->where('user_id', $rawStudentId)
                ->orWhere('id', $rawStudentId)
                ->first();
            $resolvedUserId = ($studentProfile && !empty($studentProfile->user_id))
                ? (int) $studentProfile->user_id
                : $rawStudentId;

            $hasExamScoreColumn = $this->hasColumnCached('grades', 'exam_score');
            $isExamScoreFillable = in_array('exam_score', (new Grade())->getFillable(), true);
            $hasExamKey = $hasExamScoreColumn && array_key_exists('exam_score', $validated);

            $updatePayload = [
                'assignment_score' => $validated['assignment_score'] ?? null,
                'quiz_score' => $validated['quiz_score'] ?? null,
                'midterm_score' => $validated['midterm_score'] ?? null,
                'final_score' => $validated['final_score'] ?? null,
                'grade_letter' => $validated['grade_letter'] ?? null,
            ];

            if ($hasExamKey && $isExamScoreFillable) {
                $updatePayload['exam_score'] = $validated['exam_score'];
            }

            $grade = Grade::updateOrCreate(
                [
                    'student_id' => $resolvedUserId,
                    'course_id' => (int) $validated['course_id'],
                ],
                $updatePayload
            );

            if ($hasExamKey && !$isExamScoreFillable) {
                DB::table('grades')
                    ->where('id', $grade->id)
                    ->update(['exam_score' => $validated['exam_score']]);
                $grade->exam_score = $validated['exam_score'];
            }

            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'grade' => $grade,
                'message' => 'បានរក្សាទុកពិន្ទុដោយជោគជ័យ',
            ], 201);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យពិន្ទុដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Throwable $e) {
            Log::error('Teacher storeGrade error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការបង្កើតពិន្ទុ: ' . $e->getMessage(),
            ], 500);
        }
    }

    // --- Lesson Management ---
    public function getLessons(Request $request)
    {
        try {
            $courseIds = $this->teacherCourseQuery()->pluck('id');
            $fileCols = ['id', 'lesson_id', 'file_name', 'file_path', 'file_type', 'created_at', 'updated_at'];

            $query = Lesson::with([
                'course:id,course_code,course_name,department_id,teacher_id,credit',
                'files' => function ($q) use ($fileCols) {
                    $q->select($fileCols);
                },
                'videos:id,lesson_id,title,video_url,duration,created_at,updated_at',
            ])
                ->where(function ($q) use ($courseIds) {
                    if ($courseIds->isNotEmpty()) {
                        $q->whereIn('course_id', $courseIds)
                          ->orWhere('created_by', auth()->id());
                    } else {
                        $q->where('created_by', auth()->id());
                    }
                });

            if ($request->has('course_id') && !empty($request->course_id)) {
                $query->where('course_id', $request->course_id);
            }

            $lessons = $query->orderBy('lesson_order')->get();

            return response()->json($lessons);
        } catch (\Throwable $e) {
            Log::error('Teacher getLessons error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកទិន្នន័យមេរៀន: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function createLesson(Request $request)
    {
        $validated = $request->validate([
            'course_id' => 'required|exists:courses,id',
            'title' => 'required|string|max:255',
            'description' => 'nullable|string',
            'lesson_order' => 'nullable|integer|min:0',
        ]);

        $this->findAuthorizedCourse($validated['course_id']);

        $validated['created_by'] = auth()->id();
        $validated['lesson_order'] = $validated['lesson_order'] ?? 0;

        $lesson = Lesson::create($validated);

        Cache::forget('admin_overview_report');
        $this->clearTeacherDashboardCache();

        return response()->json([
            'lesson' => $lesson->load(['course', 'files', 'videos']),
            'message' => 'Lesson created successfully',
        ], 201);
    }

    public function updateLesson(Request $request, $id)
    {
        try {
            $courseIds = $this->teacherCourseQuery()->pluck('id');
            $lesson = Lesson::where(function ($q) use ($courseIds) {
                $q->whereIn('course_id', $courseIds)
                  ->orWhere('created_by', auth()->id());
            })->findOrFail($id);

            $validated = $request->validate([
                'course_id' => 'required|exists:courses,id',
                'title' => 'required|string|max:255',
                'description' => 'nullable|string',
                'lesson_order' => 'nullable|integer|min:0',
            ]);

            $this->findAuthorizedCourse($validated['course_id']);

            $lesson->update($validated);
            $this->clearTeacherDashboardCache();

            return response()->json([
                'lesson' => $lesson->load(['course', 'files', 'videos']),
                'message' => 'Lesson updated successfully',
            ]);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Throwable $e) {
            Log::error('Teacher updateLesson error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការកែប្រែមេរៀន: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function deleteLesson($id)
    {
        try {
            $courseIds = $this->teacherCourseQuery()->pluck('id');
            $lesson = Lesson::where(function ($q) use ($courseIds) {
                $q->whereIn('course_id', $courseIds)
                  ->orWhere('created_by', auth()->id());
            })->findOrFail($id);

            foreach ($lesson->files as $file) {
                if (
                    $file->file_path &&
                    !str_starts_with($file->file_path, 'http') &&
                    !str_starts_with($file->file_path, 'data:')
                ) {
                    Storage::disk('public')->delete($file->file_path);
                }
                $file->delete();
            }

            foreach ($lesson->videos as $video) {
                if (
                    $video->video_url &&
                    !str_starts_with($video->video_url, 'http') &&
                    !str_starts_with($video->video_url, '//') &&
                    !str_starts_with($video->video_url, 'data:')
                ) {
                    Storage::disk('public')->delete($video->video_url);
                }
                $video->delete();
            }

            $lesson->delete();

            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => 'បានលុបមេរៀនដោយជោគជ័យ',
            ]);
        } catch (\Throwable $e) {
            Log::error('Teacher deleteLesson error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការលុបមេរៀន: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function uploadLessonFile(Request $request)
    {
        $request->validate([
            'lesson_id' => 'required|exists:lessons,id',
            'file' => 'required|file|max:20480',
        ]);

        $courseIds = $this->teacherCourseQuery()->pluck('id');
        Lesson::where(function ($q) use ($courseIds) {
            $q->whereIn('course_id', $courseIds)
              ->orWhere('created_by', auth()->id());
        })->findOrFail($request->lesson_id);

        $file = $request->file('file');
        $realPath = $file->getRealPath() ?: $file->getPathname();
        $rawBytes = ($realPath && file_exists($realPath)) ? file_get_contents($realPath) : null;
        $filePath = $file->store('lesson_files', 'public');

        try {
            if (!Schema::hasColumn('lesson_files', 'file_data')) {
                DB::statement('ALTER TABLE lesson_files ADD COLUMN file_data LONGTEXT NULL');
            }
            if (!Schema::hasColumn('lesson_files', 'mime_type')) {
                DB::statement('ALTER TABLE lesson_files ADD COLUMN mime_type VARCHAR(120) NULL');
            }
        } catch (\Throwable $e) {
        }

        $lessonFile = LessonFile::create([
            'lesson_id' => $request->lesson_id,
            'file_name' => $file->getClientOriginalName(),
            'file_path' => $filePath,
            'file_type' => $file->getClientOriginalExtension(),
        ]);

        $extraColumns = [];
        if ($rawBytes !== null && Schema::hasColumn('lesson_files', 'file_data')) {
            $extraColumns['file_data'] = base64_encode($rawBytes);
        }
        if (Schema::hasColumn('lesson_files', 'mime_type')) {
            $extraColumns['mime_type'] = $file->getMimeType() ?: 'application/octet-stream';
        }
        if (!empty($extraColumns)) {
            DB::table('lesson_files')->where('id', $lessonFile->id)->update($extraColumns);
        }

        $lessonFile->makeHidden(['file_data']);

        return response()->json([
            'file' => $lessonFile,
            'message' => 'File uploaded successfully',
        ]);
    }

    public function deleteLessonFile($id)
    {
        try {
            $lessonFile = LessonFile::select('id', 'lesson_id', 'file_name', 'file_path')->find($id);
            if (!$lessonFile) {
                return response()->json([
                    'message' => 'បានលុបឯកសារដោយជោគជ័យ',
                ]);
            }

            $lesson = Lesson::select('id', 'course_id', 'created_by')->find($lessonFile->lesson_id);
            if ($lesson && (int) $lesson->created_by !== (int) auth()->id()) {
                $this->findAuthorizedCourse($lesson->course_id);
            }

            if (
                !empty($lessonFile->file_path) &&
                !str_starts_with($lessonFile->file_path, 'http') &&
                !str_starts_with($lessonFile->file_path, 'data:')
            ) {
                try {
                    $cleanPath = preg_replace('/^\/?storage\//', '', ltrim($lessonFile->file_path, '/'));
                    Storage::disk('public')->delete($cleanPath);
                } catch (\Throwable $e) {
                }
            }

            DB::table('lesson_files')->where('id', $lessonFile->id)->delete();
            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => 'បានលុបឯកសារដោយជោគជ័យ',
            ]);
        } catch (\Throwable $e) {
            Log::error('Teacher deleteLessonFile error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការលុបឯកសារ',
            ], 500);
        }
    }

    public function uploadVideo(Request $request)
    {
        $request->validate([
            'lesson_id' => 'required|exists:lessons,id',
            'title' => 'required|string|max:255',
            'video' => 'nullable|file|mimes:mp4,mov,avi,wmv|max:204800',
            'video_url' => 'nullable|string',
            'duration' => 'nullable|string',
        ]);

        $courseIds = $this->teacherCourseQuery()->pluck('id');
        Lesson::where(function ($q) use ($courseIds) {
            $q->whereIn('course_id', $courseIds)
              ->orWhere('created_by', auth()->id());
        })->findOrFail($request->lesson_id);

        $filePath = '';
        if ($request->hasFile('video')) {
            $video = $request->file('video');
            $filePath = $video->store('videos', 'public');
        } elseif (!empty($request->video_url)) {
            $filePath = trim($request->video_url);
        } else {
            return response()->json(['message' => 'សូមបញ្ចូលវីដេអូ ឬ តំណភ្ជាប់ YouTube'], 422);
        }

        $videoRecord = Video::create([
            'lesson_id' => $request->lesson_id,
            'title' => trim($request->title),
            'video_url' => $filePath,
            'duration' => $request->duration ?? null,
        ]);

        return response()->json([
            'video' => $videoRecord,
            'message' => 'Video uploaded successfully',
        ]);
    }

    public function deleteVideo($id)
    {
        try {
            $video = Video::find($id);
            if (!$video) {
                return response()->json([
                    'message' => 'បានលុបវីដេអូដោយជោគជ័យ',
                ]);
            }

            $lesson = Lesson::select('id', 'course_id', 'created_by')->find($video->lesson_id);
            if ($lesson && (int) $lesson->created_by !== (int) auth()->id()) {
                $this->findAuthorizedCourse($lesson->course_id);
            }

            if (
                !empty($video->video_url) &&
                !str_starts_with($video->video_url, 'http') &&
                !str_starts_with($video->video_url, '//') &&
                !str_starts_with($video->video_url, 'data:')
            ) {
                try {
                    $cleanPath = preg_replace('/^\/?storage\//', '', ltrim($video->video_url, '/'));
                    Storage::disk('public')->delete($cleanPath);
                } catch (\Throwable $e) {
                }
            }

            DB::table('videos')->where('id', $video->id)->delete();
            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => 'បានលុបវីដេអូដោយជោគជ័យ',
            ]);
        } catch (\Throwable $e) {
            Log::error('Teacher deleteVideo error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការលុបវីដេអូ',
            ], 500);
        }
    }

    // --- Assignment Management ---
   public function getTeacherAssignments(Request $request)
    {
        try {
            $userId = auth()->id();
            $courseIds = $this->teacherCourseQuery()->pluck('id');

            $asgCols = [
                'id', 'course_id', 'title', 'description', 'due_date',
                'total_score', 'created_by', 'created_at', 'updated_at',
            ];
            if ($this->hasColumnCached('assignments', 'file_path')) {
                $asgCols[] = 'file_path';
            }
            if ($this->hasColumnCached('assignments', 'original_filename')) {
                $asgCols[] = 'original_filename';
            }

            $query = Assignment::select($asgCols)
                ->with(['course:id,course_code,course_name,department_id,teacher_id'])
                ->withCount('submissions')
                ->where(function ($q) use ($courseIds, $userId) {
                    if ($courseIds->isNotEmpty()) {
                        $q->whereIn('course_id', $courseIds);
                        if ($userId) {
                            $q->orWhere('created_by', $userId);
                        }
                    } elseif ($userId) {
                        $q->where('created_by', $userId);
                    } else {
                        $q->whereRaw('1 = 0');
                    }
                });

            if ($request->has('course_id') && !empty($request->course_id)) {
                $query->where('course_id', $request->course_id);
            }

            if ($request->filled('search')) {
                $search = trim($request->search);
                $query->where('title', 'like', "%{$search}%");
            }

            $query->orderBy('created_at', 'desc');

            if ($request->has('per_page') || $request->has('page')) {
                $perPage = max(1, min((int) $request->input('per_page', 15), 100));
                $paginated = $query->paginate($perPage);

                return response()->json([
                    'data' => $paginated->items(),
                    'total' => $paginated->total(),
                    'current_page' => $paginated->currentPage(),
                    'last_page' => $paginated->lastPage(),
                    'per_page' => $paginated->perPage(),
                ]);
            }

            $assignments = $query->get();

            return response()->json($assignments);
        } catch (\Throwable $e) {
            Log::error('Teacher getTeacherAssignments error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកកិច្ចការ: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function createAssignment(Request $request)
    {
        $validated = $request->validate([
            'course_id' => 'required|exists:courses,id',
            'title' => 'required|string|max:255',
            'description' => 'nullable|string',
            'due_date' => 'required|date',
            'total_score' => 'nullable|numeric|min:0',
            'file' => 'nullable|file|max:20480',
        ]);

        $this->findAuthorizedCourse($validated['course_id']);
        $this->ensureAssignmentFileSchemaOnce();

        $filePath = null;
        $originalName = null;
        $rawBytes = null;
        $mime = 'application/octet-stream';

        if ($request->hasFile('file')) {
            $file = $request->file('file');
            $originalName = $file->getClientOriginalName();
            $mime = $file->getMimeType() ?: 'application/octet-stream';
            $realPath = $file->getRealPath() ?: $file->getPathname();
            $rawBytes = ($realPath && file_exists($realPath)) ? file_get_contents($realPath) : null;
            $filePath = $file->store('assignments', 'public');
        }

        $dueDate = $validated['due_date'];
        $hasFilePathCol = $this->hasColumnCached('assignments', 'file_path');
        $hasOrigNameCol = $this->hasColumnCached('assignments', 'original_filename');
        $hasFileDataCol = $this->hasColumnCached('assignments', 'file_data');

        $assignment = DB::transaction(function () use ($validated, $dueDate, $filePath, $originalName, $hasFilePathCol, $hasOrigNameCol) {
            $asg = Assignment::create([
                'course_id' => $validated['course_id'],
                'title' => trim($validated['title']),
                'description' => trim((string) ($validated['description'] ?? '')),
                'due_date' => $dueDate,
                'total_score' => $validated['total_score'] ?? 20,
                'created_by' => auth()->id(),
            ]);

            $extra = [];
            if ($filePath && $hasFilePathCol) {
                $extra['file_path'] = $filePath;
            }
            if ($originalName && $hasOrigNameCol) {
                $extra['original_filename'] = $originalName;
            }
            if (!empty($extra)) {
                DB::table('assignments')->where('id', $asg->id)->update($extra);
                $asg->file_path = $filePath;
                $asg->original_filename = $originalName;
            }

            return $asg;
        });

        // ✅ រក្សាទុក Base64 ចូល Database នៅផ្ទៃខាងក្រោយក្រោយផ្ញើ Response រួច (មិនឱ្យយឺត API)
        if ($rawBytes !== null && $hasFileDataCol) {
            $asgId = $assignment->id;
            app()->terminating(function () use ($asgId, $rawBytes, $mime) {
                try {
                    DB::table('assignments')->where('id', $asgId)->update([
                        'file_data' => 'data:' . $mime . ';base64,' . base64_encode($rawBytes),
                    ]);
                } catch (\Throwable $bgErr) {
                    Log::warning('Background assignment base64 save warning: ' . $bgErr->getMessage());
                }
            });
        }

        $assignment->makeHidden(['file_data']);
        Cache::forget('admin_overview_report');
        $this->clearTeacherDashboardCache();

        return response()->json([
            'assignment' => $assignment->load('course'),
            'message' => 'Assignment created successfully',
        ], 201);
    }

    public function updateAssignment(Request $request, $id)
    {
        try {
            $courseIds = $this->teacherCourseQuery()->pluck('id');
            $assignment = Assignment::where(function ($q) use ($courseIds) {
                $q->whereIn('course_id', $courseIds)
                  ->orWhere('created_by', auth()->id());
            })->findOrFail($id);

            $validated = $request->validate([
                'course_id' => 'required|exists:courses,id',
                'title' => 'required|string|max:255',
                'description' => 'nullable|string',
                'due_date' => 'required|date',
                'total_score' => 'required|numeric|min:0',
                'file' => 'nullable|file|max:20480',
                'remove_file' => 'nullable|boolean',
            ]);

            $this->findAuthorizedCourse($validated['course_id']);
            $this->ensureAssignmentFileSchemaOnce();

            $dueDate = $validated['due_date'];

            $assignment->update([
                'course_id' => $validated['course_id'],
                'title' => trim($validated['title']),
                'description' => trim((string) ($validated['description'] ?? '')),
                'due_date' => $dueDate,
                'total_score' => $validated['total_score'],
            ]);

            $hasFilePathCol = $this->hasColumnCached('assignments', 'file_path');
            $hasOrigNameCol = $this->hasColumnCached('assignments', 'original_filename');
            $hasFileDataCol = $this->hasColumnCached('assignments', 'file_data');

            if ($request->hasFile('file')) {
                if (!empty($assignment->file_path) && !str_starts_with($assignment->file_path, 'http') && !str_starts_with($assignment->file_path, 'data:')) {
                    $cleanOldPath = preg_replace('/^\/?storage\//', '', ltrim($assignment->file_path, '/'));
                    Storage::disk('public')->delete($cleanOldPath);
                }
                $file = $request->file('file');
                $originalName = $file->getClientOriginalName();
                $mime = $file->getMimeType() ?: 'application/octet-stream';
                $realPath = $file->getRealPath() ?: $file->getPathname();
                $rawBytes = ($realPath && file_exists($realPath)) ? file_get_contents($realPath) : null;
                $filePath = $file->store('assignments', 'public');

                $extra = [];
                if ($hasFilePathCol) $extra['file_path'] = $filePath;
                if ($hasOrigNameCol) $extra['original_filename'] = $originalName;
                if (!empty($extra)) {
                    DB::table('assignments')->where('id', $assignment->id)->update($extra);
                    $assignment->file_path = $filePath;
                    $assignment->original_filename = $originalName;
                }

                if ($rawBytes !== null && $hasFileDataCol) {
                    $asgId = $assignment->id;
                    app()->terminating(function () use ($asgId, $rawBytes, $mime) {
                        try {
                            DB::table('assignments')->where('id', $asgId)->update([
                                'file_data' => 'data:' . $mime . ';base64,' . base64_encode($rawBytes),
                            ]);
                        } catch (\Throwable $bgErr) {
                            Log::warning('Background assignment update base64 warning: ' . $bgErr->getMessage());
                        }
                    });
                }
            } elseif ($request->boolean('remove_file')) {
                if (!empty($assignment->file_path) && !str_starts_with($assignment->file_path, 'http') && !str_starts_with($assignment->file_path, 'data:')) {
                    $cleanOldPath = preg_replace('/^\/?storage\//', '', ltrim($assignment->file_path, '/'));
                    Storage::disk('public')->delete($cleanOldPath);
                }
                $clearCols = [];
                if ($hasFilePathCol) $clearCols['file_path'] = null;
                if ($hasOrigNameCol) $clearCols['original_filename'] = null;
                if ($hasFileDataCol) $clearCols['file_data'] = null;
                if (!empty($clearCols)) {
                    DB::table('assignments')->where('id', $assignment->id)->update($clearCols);
                    $assignment->file_path = null;
                    $assignment->original_filename = null;
                }
            }

            $assignment->makeHidden(['file_data']);
            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'assignment' => $assignment->load('course'),
                'message' => 'Assignment updated successfully',
            ]);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Throwable $e) {
            Log::error('Teacher updateAssignment error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការកែប្រែកិច្ចការ: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function deleteAssignment($id)
    {
        try {
            $courseIds = $this->teacherCourseQuery()->pluck('id');
            $assignment = Assignment::where(function ($q) use ($courseIds) {
                $q->whereIn('course_id', $courseIds)
                  ->orWhere('created_by', auth()->id());
            })->findOrFail($id);

            if ($assignment->submissions()->exists()) {
                return response()->json([
                    'message' => 'មិនអាចលុបកិច្ចការដែលមានសិស្សដាក់រួចហើយបានទេ',
                ], 400);
            }

            if (
                !empty($assignment->file_path) &&
                !str_starts_with($assignment->file_path, 'http') &&
                !str_starts_with($assignment->file_path, 'data:')
            ) {
                try {
                    $cleanPath = preg_replace('/^\/?storage\//', '', ltrim($assignment->file_path, '/'));
                    Storage::disk('public')->delete($cleanPath);
                } catch (\Throwable $e) {
                }
            }

            $assignment->delete();

            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => 'បានលុបកិច្ចការដោយជោគជ័យ',
            ]);
        } catch (\Throwable $e) {
            Log::error('Teacher deleteAssignment error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការលុបកិច្ចការ',
            ], 500);
        }
    }

    public function getAssignments($courseId)
    {
        $this->findAuthorizedCourse($courseId);

        $assignments = Assignment::withCount('submissions')
            ->where('course_id', $courseId)
            ->get();

        return response()->json($assignments);
    }

    public function getAssignmentSubmissions($assignmentId)
    {
        try {
            $assignment = Assignment::with(['course:id,course_code,course_name,teacher_id'])->findOrFail($assignmentId);

            $teacherIds = $this->getTeacherCourseIds();
            if ($assignment->created_by !== auth()->id() && !in_array((int) ($assignment->course->teacher_id ?? 0), $teacherIds)) {
                return response()->json([
                    'message' => 'Unauthorized action',
                ], 403);
            }

            $subCols = [
                'id', 'assignment_id', 'student_id', 'file_path', 'submitted_at', 'score', 'feedback', 'created_at', 'updated_at',
            ];
           if ($this->hasColumnCached('assignment_submissions', 'original_filename')) {
                $subCols[] = 'original_filename';
            }

            $rawSubmissions = AssignmentSubmission::select($subCols)
                ->with(['student:id,first_name,last_name,email,gender'])
                ->where('assignment_id', $assignmentId)
                ->orderBy('submitted_at', 'desc')
                ->get();

            $studentIds = $rawSubmissions->pluck('student_id')->filter()->unique()->all();
            $profilesByUserId = !empty($studentIds)
                ? Student::select('id', 'user_id', 'student_code', 'gender', 'study_shift', 'batch_year')
                    ->whereIn('user_id', $studentIds)
                    ->orWhereIn('id', $studentIds)
                    ->get()
                : collect();

            $mapByUserId = $profilesByUserId->keyBy('user_id');
            $mapById = $profilesByUserId->keyBy('id');

            $submissions = $rawSubmissions->map(function ($submission) use ($mapByUserId, $mapById) {
                $stuProfile = $mapByUserId->get($submission->student_id) ?? $mapById->get($submission->student_id);
                $studentObj = $submission->student ? $submission->student->toArray() : [];

                if ($stuProfile) {
                    $studentObj['gender'] = $stuProfile->gender ?? ($studentObj['gender'] ?? '');
                    $studentObj['study_shift'] = $stuProfile->study_shift ?? 'Monday-Friday';
                    $studentObj['batch_year'] = $stuProfile->batch_year ?? '';
                    $studentObj['student_code'] = $stuProfile->student_code ?? '';
                }

                $fileUrl = null;
                if ($submission->file_path) {
                    if (
                        str_starts_with($submission->file_path, 'http') ||
                        str_starts_with($submission->file_path, 'data:')
                    ) {
                        $fileUrl = $submission->file_path;
                    } else {
                        $fileUrl = asset('storage/' . ltrim(preg_replace('/^\/?storage\//', '', $submission->file_path), '/'));
                    }
                }

                return [
                    'id' => $submission->id,
                    'assignment_id' => $submission->assignment_id,
                    'student_id' => $submission->student_id,
                    'study_shift' => $studentObj['study_shift'] ?? 'Monday-Friday',
                    'student' => $studentObj,
                    'file_path' => $submission->file_path,
                    'original_filename' => $submission->original_filename ?? basename((string) $submission->file_path),
                    'file_url' => $fileUrl,
                    'submitted_at' => $submission->submitted_at,
                    'score' => $submission->score,
                    'feedback' => $submission->feedback,
                    'created_at' => $submission->created_at,
                    'updated_at' => $submission->updated_at,
                ];
            });

            return response()->json([
                'assignment' => $assignment,
                'submissions' => $submissions,
            ]);
        } catch (\Throwable $e) {
            Log::error('Teacher getAssignmentSubmissions error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកការដាក់កិច្ចការ: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function gradeSubmission(Request $request, $submissionId)
    {
        try {
            $submission = AssignmentSubmission::select([
                'id', 'assignment_id', 'student_id', 'file_path', 'submitted_at', 'score', 'feedback', 'created_at', 'updated_at',
            ])
                ->with('assignment.course')
                ->findOrFail($submissionId);
            $assignment = $submission->assignment;

            $teacherIds = $this->getTeacherCourseIds();
            if ($assignment->created_by !== auth()->id() && !in_array((int) ($assignment->course->teacher_id ?? 0), $teacherIds)) {
                return response()->json([
                    'message' => 'Unauthorized action',
                ], 403);
            }

            $maxScore = ((float) ($assignment->total_score ?? 0) > 0) ? (float) $assignment->total_score : 20;
            $validated = $request->validate([
                'score' => "nullable|numeric|min:0|max:{$maxScore}",
                'feedback' => 'nullable|string',
            ]);

            $submission->update([
                'score' => $validated['score'] ?? null,
                'feedback' => $validated['feedback'] ?? null,
            ]);

            if ($assignment && $assignment->course_id && $submission->student_id) {
                $courseAssignments = Assignment::select('id', 'total_score')
                    ->where('course_id', $assignment->course_id)
                    ->get();
                $allAssignIds = $courseAssignments->pluck('id');

                $studentSubs = AssignmentSubmission::select('assignment_id', 'score')
                    ->whereIn('assignment_id', $allAssignIds)
                    ->where('student_id', $submission->student_id)
                    ->whereNotNull('score')
                    ->get()
                    ->groupBy('assignment_id');

                $totalEarned = 0;
                $totalMax = 0;
                $hasGraded = false;

                foreach ($courseAssignments as $ca) {
                    $subsForAssign = $studentSubs->get($ca->id, collect());
                    if ($subsForAssign->isNotEmpty()) {
                       $maxS = ((float) ($ca->total_score ?? 0) > 0) ? (float) $ca->total_score : 20;
                        if ($maxS > 0) {
                            $totalEarned += (float) $subsForAssign->max('score');
                            $totalMax += $maxS;
                            $hasGraded = true;
                        }
                    }
                }

                if ($hasGraded && $totalMax > 0) {
                    $assignPercent = round(($totalEarned / $totalMax) * 100, 2);
                    Grade::updateOrCreate(
                        [
                            'student_id' => $submission->student_id,
                            'course_id' => $assignment->course_id,
                        ],
                        [
                            'assignment_score' => $assignPercent,
                        ]
                    );
                }
            }

            $this->clearTeacherDashboardCache();

            return response()->json([
                'submission' => $submission->load(['student:id,first_name,last_name,email']),
                'message' => 'បានកែប្រែពិន្ទុ និងការផ្តល់មតិយោបល់ដោយជោគជ័យ',
            ]);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Throwable $e) {
            Log::error('Teacher gradeSubmission error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការដាក់ពិន្ទុ: ' . $e->getMessage(),
            ], 500);
        }
    }

    // --- Quiz Management ---
    public function getTeacherQuizzes(Request $request)
    {
        try {
            $courseIds = $this->teacherCourseQuery()->pluck('id');

            $query = Quiz::with([
                'course:id,course_code,course_name,department_id,teacher_id',
                'questions:id,quiz_id,question_text,question_type,mark',
                'questions.options:id,question_id,option_text,is_correct',
            ])
                ->withCount(['questions', 'attempts'])
                ->whereIn('course_id', $courseIds);

            if ($request->has('course_id') && !empty($request->course_id)) {
                $query->where('course_id', $request->course_id);
            }

            if ($request->filled('search')) {
                $search = trim($request->search);
                $query->where('title', 'like', "%{$search}%");
            }

            $query->orderBy('created_at', 'desc');

            if ($request->has('per_page') || $request->has('page')) {
                $perPage = max(1, min((int) $request->input('per_page', 15), 100));
                $paginated = $query->paginate($perPage);

                return response()->json([
                    'data' => $paginated->items(),
                    'total' => $paginated->total(),
                    'current_page' => $paginated->currentPage(),
                    'last_page' => $paginated->lastPage(),
                    'per_page' => $paginated->perPage(),
                ]);
            }

            $quizzes = $query->get();

            return response()->json($quizzes);
        } catch (\Throwable $e) {
            Log::error('Teacher getTeacherQuizzes error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកកម្រងសំណួរ: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function createQuiz(Request $request)
    {
        $validated = $request->validate([
            'course_id' => 'required|exists:courses,id',
            'title' => 'required|string|max:255',
            'duration' => 'required|integer|min:1',
            'total_mark' => 'required|numeric|min:0',
            'start_date' => 'required|date',
            'end_date' => 'required|date|after:start_date',
        ]);

        $this->findAuthorizedCourse($validated['course_id']);

        // ✅ ដោះស្រាយបញ្ហា Timezone៖ រក្សាទុកម៉ោងពិតប្រាកដដែល Frontend ផ្ញើមក (មិនបំប្លែង)
        $startDate = $validated['start_date'];
        $endDate = $validated['end_date'];

        $quiz = DB::transaction(function () use ($validated, $startDate, $endDate) {
            return Quiz::create([
                'course_id' => $validated['course_id'],
                'title' => $validated['title'],
                'duration' => $validated['duration'],
                'total_mark' => $validated['total_mark'],
                'start_date' => $startDate,
                'end_date' => $endDate,
            ]);
        });

        Cache::forget('admin_overview_report');
        $this->clearTeacherDashboardCache();

        return response()->json([
            'quiz' => $quiz->load('course'),
            'message' => 'Quiz created successfully',
        ], 201);
    }

    public function importQuizzes(Request $request)
    {
        try {
            $validated = $request->validate([
                'course_id' => 'nullable|exists:courses,id',
                'quizzes' => 'required|array|min:1',
                'quizzes.*.title' => 'required|string|max:255',
                'quizzes.*.course_id' => 'nullable|exists:courses,id',
                'quizzes.*.duration' => 'nullable|integer|min:1',
                'quizzes.*.total_mark' => 'nullable|numeric|min:0',
                'quizzes.*.start_date' => 'nullable|date',
                'quizzes.*.end_date' => 'nullable|date',
                'quizzes.*.questions' => 'nullable|array',
                'quizzes.*.questions.*.question_text' => 'required|string',
                'quizzes.*.questions.*.question_type' => 'nullable|in:MCQ,TrueFalse,Essay',
                'quizzes.*.questions.*.mark' => 'nullable|numeric|min:0',
                'quizzes.*.questions.*.options' => 'nullable|array',
            ]);

            // ✅ ធានា Schema មុនចូល DB::transaction (កុំឱ្យ ALTER TABLE បង្ក implicit commit)
            $this->ensureQuestionTypeSupportsEssayOnce();
            $hasOptTimestamps = $this->hasColumnCached('question_options', 'created_at');

            $importedQuizzes = [];

            DB::transaction(function () use ($validated, $hasOptTimestamps, &$importedQuizzes) {
                $now = now();

                foreach ($validated['quizzes'] as $quizData) {
                    $courseId = $quizData['course_id'] ?? $validated['course_id'] ?? null;
                    if (!$courseId) {
                        throw new \Exception('គ្រប់កម្រងសំណួរត្រូវមាន course_id ត្រឹមត្រូវ');
                    }

                    $this->findAuthorizedCourse($courseId);

                    $startDate = !empty($quizData['start_date'])
                        ? $quizData['start_date']
                        : now()->timezone('Asia/Phnom_Penh')->format('Y-m-d H:i:s');
                    $endDate = !empty($quizData['end_date'])
                        ? $quizData['end_date']
                        : Carbon::parse($startDate)->addDays(7)->format('Y-m-d H:i:s');

                    $quiz = Quiz::create([
                        'course_id' => $courseId,
                        'title' => trim($quizData['title']),
                        'duration' => $quizData['duration'] ?? 30,
                        'total_mark' => $quizData['total_mark'] ?? 20,
                        'start_date' => $startDate,
                        'end_date' => $endDate,
                    ]);

                    $optionsToInsert = [];

                    if (isset($quizData['questions']) && is_array($quizData['questions'])) {
                        foreach ($quizData['questions'] as $qData) {
                            $qType = $qData['question_type'] ?? 'MCQ';
                            $question = Question::create([
                                'quiz_id' => $quiz->id,
                                'question_text' => trim($qData['question_text']),
                                'question_type' => $qType,
                                'mark' => $qData['mark'] ?? 1,
                            ]);

                            if ($qType !== 'Essay' && isset($qData['options']) && is_array($qData['options'])) {
                                foreach ($qData['options'] as $opt) {
                                    $row = [
                                        'question_id' => $question->id,
                                        'option_text' => (string) ($opt['option_text'] ?? ''),
                                        'is_correct' => filter_var($opt['is_correct'] ?? false, FILTER_VALIDATE_BOOLEAN) ? 1 : 0,
                                    ];
                                    if ($hasOptTimestamps) {
                                        $row['created_at'] = $now;
                                        $row['updated_at'] = $now;
                                    }
                                    $optionsToInsert[] = $row;
                                }
                            }
                        }
                    }

                    // ✅ បញ្ចូលជម្រើសចម្លើយទាំងអស់ក្នុង ១ Query ជំនួសឱ្យ Loop ម្ដងមួយៗ
                    if (!empty($optionsToInsert)) {
                        DB::table('question_options')->insert($optionsToInsert);
                    }

                    $importedQuizzes[] = $quiz
                        ->load(['course', 'questions.options'])
                        ->loadCount(['questions', 'attempts']);
                }
            });

            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'quizzes' => $importedQuizzes,
                'message' => 'បាននាំចូលកម្រងសំណួរដោយជោគជ័យ',
            ], 201);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'ទម្រង់ទិន្នន័យសំណួរមិនត្រឹមត្រូវ',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Throwable $e) {
            Log::error('Teacher importQuizzes error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការនាំចូលកម្រងសំណួរ: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function updateQuiz(Request $request, $id)
    {
        try {
            $quiz = Quiz::findOrFail($id);
            $this->findAuthorizedCourse($quiz->course_id);

            $validated = $request->validate([
                'course_id' => 'required|exists:courses,id',
                'title' => 'required|string|max:255',
                'duration' => 'required|integer|min:1',
                'total_mark' => 'required|numeric|min:0',
                'start_date' => 'required|date',
                'end_date' => 'required|date|after:start_date',
            ]);

            $this->findAuthorizedCourse($validated['course_id']);

            $startDate = $validated['start_date'];
            $endDate = $validated['end_date'];

            $quiz->update([
                'course_id' => $validated['course_id'],
                'title' => trim($validated['title']),
                'duration' => $validated['duration'],
                'total_mark' => $validated['total_mark'],
                'start_date' => $startDate,
                'end_date' => $endDate,
            ]);

            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'quiz' => $quiz->load('course'),
                'message' => 'Quiz updated successfully',
            ]);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Throwable $e) {
            Log::error('Teacher updateQuiz error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការកែប្រែកម្រងសំណួរ: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function deleteQuiz($id)
    {
        try {
            $quiz = Quiz::find($id);
            if (!$quiz) {
                return response()->json([
                    'message' => 'បានលុបកម្រងសំណួរដោយជោគជ័យ',
                ]);
            }

            $this->findAuthorizedCourse($quiz->course_id);

            DB::transaction(function () use ($quiz) {
                $questionIds = DB::table('questions')
                    ->where('quiz_id', $quiz->id)
                    ->pluck('id')
                    ->toArray();

                if (!empty($questionIds)) {
                    DB::table('question_options')->whereIn('question_id', $questionIds)->delete();
                    DB::table('questions')->whereIn('id', $questionIds)->delete();
                }

                DB::table('quiz_attempts')->where('quiz_id', $quiz->id)->delete();
                DB::table('quizzes')->where('id', $quiz->id)->delete();
            });

            Cache::forget('admin_overview_report');
            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => 'បានលុបកម្រងសំណួរដោយជោគជ័យ',
            ]);
        } catch (\Throwable $e) {
            Log::error('Teacher deleteQuiz error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការលុបកម្រងសំណួរ: ' . $e->getMessage(),
            ], 500);
        }
    }

   public function addQuestion(Request $request, $quizId)
    {
        try {
            $validated = $request->validate([
                'question_text' => 'required|string',
                'question_type' => 'required|in:MCQ,TrueFalse,Essay',
                'mark' => 'required|numeric|min:0',
                'model_answer' => 'nullable|string',
                'options' => 'nullable|array',
                'options.*.option_text' => 'required_with:options|string',
                'options.*.is_correct' => 'required_with:options|boolean',
            ]);

            if (in_array($validated['question_type'], ['MCQ', 'TrueFalse'])) {
                $optionsList = $validated['options'] ?? [];
                if (!is_array($optionsList) || count($optionsList) < 2) {
                    return response()->json([
                        'message' => 'សូមបញ្ចូលជម្រើសចម្លើយយ៉ាងតិច ២ សម្រាប់សំណួរជ្រើសរើស!',
                    ], 422);
                }
            }

            $quiz = Quiz::findOrFail($quizId);
            $this->findAuthorizedCourse($quiz->course_id);
            $this->ensureQuestionTypeSupportsEssayOnce();

            $question = DB::transaction(function () use ($validated, $quizId) {
                $q = Question::create([
                    'quiz_id' => $quizId,
                    'question_text' => trim($validated['question_text']),
                    'question_type' => $validated['question_type'],
                    'mark' => $validated['mark'],
                ]);

                if (in_array($validated['question_type'], ['MCQ', 'TrueFalse']) && !empty($validated['options'])) {
                    foreach ($validated['options'] as $option) {
                        QuestionOption::create([
                            'question_id' => $q->id,
                            'option_text' => $option['option_text'],
                            'is_correct' => filter_var($option['is_correct'] ?? false, FILTER_VALIDATE_BOOLEAN),
                        ]);
                    }
                } elseif ($validated['question_type'] === 'Essay' && !empty($validated['model_answer'])) {
                    QuestionOption::create([
                        'question_id' => $q->id,
                        'option_text' => trim($validated['model_answer']),
                        'is_correct' => true,
                    ]);
                }

                return $q;
            });

            $this->clearTeacherDashboardCache();

            return response()->json([
                'question' => $question->load('options'),
                'message' => 'បានបន្ថែមសំណួរដោយជោគជ័យ',
            ], 201);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យសំណួរដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Throwable $e) {
            Log::error('Teacher addQuestion error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការបន្ថែមសំណួរ: ' . $e->getMessage(),
            ], 500);
        }
    }

    public function deleteQuestion($id)
    {
        try {
            $question = Question::find($id);
            if (!$question) {
                return response()->json([
                    'message' => 'បានលុបសំណួរដោយជោគជ័យ',
                ]);
            }

            $quiz = Quiz::find($question->quiz_id);
            if ($quiz) {
                $this->findAuthorizedCourse($quiz->course_id);
            }

            DB::transaction(function () use ($question) {
                DB::table('question_options')->where('question_id', $question->id)->delete();
                DB::table('questions')->where('id', $question->id)->delete();
            });

            $this->clearTeacherDashboardCache();

            return response()->json([
                'message' => 'បានលុបសំណួរដោយជោគជ័យ',
            ]);
        } catch (\Throwable $e) {
            Log::error('Teacher deleteQuestion error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការលុបសំណួរ: ' . $e->getMessage(),
            ], 500);
        }
    }

    // --- Online Exam ---
    public function getQuizzes($courseId)
    {
        $this->findAuthorizedCourse($courseId);

        $quizzes = Quiz::with(['questions.options'])
            ->where('course_id', $courseId)
            ->get();

        return response()->json($quizzes);
    }

    public function getQuizResults(Request $request, $quizId)
    {
        try {
            $quiz = Quiz::with([
                'course:id,course_code,course_name,teacher_id',
                'questions.options',
            ])->findOrFail($quizId);

            $this->findAuthorizedCourse($quiz->course_id);

            $quiz->questions->each(function ($q) {
                $q->options->each(function ($opt) {
                    $opt->makeVisible(['is_correct']);
                });
            });

            if ($request->filled('attempt_id') && $request->has('manual_score')) {
                $attemptToUpdate = QuizAttempt::where('quiz_id', $quiz->id)
                    ->findOrFail($request->input('attempt_id'));
                $maxMark = (float) ($quiz->total_mark ?? 20);
                $newScore = max(0, min($maxMark, (float) $request->input('manual_score')));
                $attemptToUpdate->update(['score' => $newScore]);

                if ($quiz->course_id && $attemptToUpdate->student_id) {
                    $courseQuizzes = Quiz::select('id', 'total_mark')
                        ->where('course_id', $quiz->course_id)
                        ->get();
                    $allQuizIds = $courseQuizzes->pluck('id');

                    $studentAttempts = QuizAttempt::select('quiz_id', 'score')
                        ->whereIn('quiz_id', $allQuizIds)
                        ->where('student_id', $attemptToUpdate->student_id)
                        ->whereNotNull('score')
                        ->get()
                        ->groupBy('quiz_id');

                    $totalEarned = 0;
                    $totalMax = 0;
                    foreach ($courseQuizzes as $cq) {
                        $atts = $studentAttempts->get($cq->id, collect());
                        if ($atts->isNotEmpty()) {
                            $mMark = (float) ($cq->total_mark ?? 20);
                            if ($mMark > 0) {
                                $totalEarned += (float) $atts->max('score');
                                $totalMax += $mMark;
                            }
                        }
                    }

                    if ($totalMax > 0) {
                        $quizPercent = round(($totalEarned / $totalMax) * 100, 2);
                        Grade::updateOrCreate(
                            [
                                'student_id' => $attemptToUpdate->student_id,
                                'course_id' => $quiz->course_id,
                            ],
                            [
                                'quiz_score' => $quizPercent,
                            ]
                        );
                    }
                }

                $this->clearTeacherDashboardCache();
            }

            $attemptColumns = ['id', 'quiz_id', 'student_id', 'score', 'started_at', 'submitted_at', 'created_at', 'updated_at'];
           if ($this->hasColumnCached('quiz_attempts', 'answers')) {
                $attemptColumns[] = 'answers';
            }

            $rawAttempts = $quiz->attempts()
                ->select($attemptColumns)
                ->with(['student:id,first_name,last_name,email,gender'])
                ->orderBy('submitted_at', 'desc')
                ->get();

            $studentIds = $rawAttempts->pluck('student_id')->filter()->unique()->all();
            $profiles = !empty($studentIds)
                ? Student::select('id', 'user_id', 'student_code', 'gender', 'study_shift', 'batch_year')
                    ->whereIn('user_id', $studentIds)
                    ->orWhereIn('id', $studentIds)
                    ->get()
                : collect();

            $mapByUserId = $profiles->keyBy('user_id');
            $mapById = $profiles->keyBy('id');

            $attempts = $rawAttempts->map(function ($attempt) use ($mapByUserId, $mapById) {
                $stuProfile = $mapByUserId->get($attempt->student_id) ?? $mapById->get($attempt->student_id);
                $studentObj = $attempt->student ? $attempt->student->toArray() : [];

                if ($stuProfile) {
                    $studentObj['gender'] = $stuProfile->gender ?? ($studentObj['gender'] ?? '');
                    $studentObj['study_shift'] = $stuProfile->study_shift ?? 'Monday-Friday';
                    $studentObj['batch_year'] = $stuProfile->batch_year ?? '';
                    $studentObj['student_code'] = $stuProfile->student_code ?? '';
                }

                $parsedAnswers = null;
                if (isset($attempt->answers)) {
                    $parsedAnswers = is_string($attempt->answers)
                        ? json_decode($attempt->answers, true)
                        : $attempt->answers;
                }

                return [
                    'id' => $attempt->id,
                    'quiz_id' => $attempt->quiz_id,
                    'student_id' => $attempt->student_id,
                    'study_shift' => $studentObj['study_shift'] ?? 'Monday-Friday',
                    'student' => $studentObj,
                    'score' => $attempt->score,
                    'answers' => $parsedAnswers,
                    'started_at' => $attempt->started_at,
                    'submitted_at' => $attempt->submitted_at,
                    'created_at' => $attempt->created_at,
                    'updated_at' => $attempt->updated_at,
                ];
            });

            return response()->json([
                'quiz' => $quiz,
                'attempts' => $attempts,
            ]);
        } catch (\Throwable $e) {
            Log::error('Teacher getQuizResults error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកលទ្ធផលកម្រងសំណួរ: ' . $e->getMessage(),
            ], 500);
        }
    }
}