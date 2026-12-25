<?php
// app/Http/Controllers/Api/TeacherCourseController.php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Course;
use App\Models\Department;
use App\Models\Teacher;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;

class TeacherCourseController extends Controller
{
    /**
     * ✅ រក្សាទុកកំណត់ត្រាគ្រូក្នុង Request Memory ដើម្បីកុំឱ្យរត់ Query ស្ទួនៗ
     */
    private ?Teacher $cachedTeacher = null;
    private bool $teacherResolved = false;

    /**
     * ទាញយកកំណត់ត្រាគ្រូបង្រៀនពីតារាង teachers ដោយផ្អែកលើ user_id ឬ email (តែ ១ ដងគត់ក្នុង ១ Request)
     */
    private function resolveTeacherRecord($user = null): ?Teacher
    {
        $user = $user ?: Auth::user();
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

        $teacher = Teacher::select('id', 'user_id', 'department_id', 'first_name', 'last_name', 'email')
            ->where('user_id', $user->id)
            ->first();

        if (!$teacher && !empty($user->email)) {
            $teacher = Teacher::select('id', 'user_id', 'department_id', 'first_name', 'last_name', 'email')
               ->whereRaw('LOWER(TRIM(email)) = ?', [strtolower(trim($user->email))])
                ->first();
        }

        $this->cachedTeacher = $teacher;
        $this->teacherResolved = true;

        return $this->cachedTeacher;
    }

   /**
     * ✅ ពិនិត្យ Foreign Key របស់ courses.teacher_id និង enrollments.student_id តាម MySQL ជាក់ស្ដែង (Cache 24 ម៉ោង)
     */
    private function getCoursesTeacherFkTable(): ?string
    {
        return Cache::remember('lms_courses_teacher_fk_table_v1', 86400, function () {
            try {
                return DB::table('information_schema.KEY_COLUMN_USAGE')
                    ->whereRaw('TABLE_SCHEMA = DATABASE()')
                    ->where('TABLE_NAME', 'courses')
                    ->where('COLUMN_NAME', 'teacher_id')
                    ->whereNotNull('REFERENCED_TABLE_NAME')
                    ->value('REFERENCED_TABLE_NAME');
            } catch (\Throwable $e) {
                return null;
            }
        });
    }

    private function getEnrollmentsStudentFkTable(): ?string
    {
        return Cache::remember('lms_enrollments_student_fk_table_v1', 86400, function () {
            try {
                return DB::table('information_schema.KEY_COLUMN_USAGE')
                    ->whereRaw('TABLE_SCHEMA = DATABASE()')
                    ->where('TABLE_NAME', 'enrollments')
                    ->where('COLUMN_NAME', 'student_id')
                    ->whereNotNull('REFERENCED_TABLE_NAME')
                    ->value('REFERENCED_TABLE_NAME');
            } catch (\Throwable $e) {
                return null;
            }
        });
    }

    /**
     * ទាញយក ID គ្រូបង្រៀនឱ្យត្រូវចំ Foreign Key របស់ courses.teacher_id (ការពារជាន់មុខវិជ្ជាគ្រូផ្សេង)
     */
    private function getTeacherIds($user = null): array
    {
        $user = $user ?: Auth::user();
        $teacher = $this->resolveTeacherRecord($user);
        $fkTable = $this->getCoursesTeacherFkTable();

        if ($fkTable === 'teachers') {
            return $teacher ? [(int) $teacher->id] : ($user ? [(int) $user->id] : []);
        }

        if ($fkTable === 'users') {
            $uid = ($teacher && $teacher->user_id) ? (int) $teacher->user_id : ($user ? (int) $user->id : null);
            return $uid ? [$uid] : [];
        }

        return array_values(array_unique(array_filter([
            ($teacher && $teacher->user_id) ? (int) $teacher->user_id : null,
            $user ? (int) $user->id : null,
            $teacher ? (int) $teacher->id : null,
        ])));
    }

    /**
     * រៀបចំទម្រង់ទិន្នន័យមុខវិជ្ជាឱ្យមានស្ថិតិគ្រប់គ្រាន់សម្រាប់ Frontend
     */
   private function extractYearNumFromBatch(?string $raw): ?string
{
    if (!$raw) return null;
    $str = preg_replace('/[\x{200B}-\x{200D}\x{FEFF}]/u', '', mb_strtolower(trim($raw), 'UTF-8'));
    $str = str_replace(['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'], ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], $str);

    if (preg_match('/ឆ្នាំ\s*(?:ទី)?\s*([1-4])/u', $str, $m)) return $m[1];
    if (preg_match('/(?:year|yr)[\s\-_]*([1-4])/i', $str, $m)) return $m[1];
    if (preg_match('/(?:^|[\s\-_(])y([1-4])(?:$|[\s\-_)])/i', $str, $m)) return $m[1];
    if (preg_match('/\b([1-4])(?:st|nd|rd|th)\b/i', $str, $m)) return $m[1];
    if (preg_match('/^([1-4])$/', $str, $m)) return $m[1];

    return null;
}

private function buildCourseYearsMap(array $courseIds): array
    {
        if (empty($courseIds)) return [];

        $enrollments = DB::table('enrollments')
            ->whereIn('course_id', $courseIds)
            ->where(function ($q) {
                $q->whereNull('status')
                  ->orWhere('status', '')
                  ->orWhereNotIn(DB::raw('LOWER(TRIM(status))'), [
                      'inactive', 'dropped', 'cancelled', 'canceled', 'withdrawn', 'rejected',
                  ]);
            })
            ->get(['course_id', 'student_id']);

        if ($enrollments->isEmpty()) return [];

        $rawIds = $enrollments->pluck('student_id')->filter()->map(fn ($id) => (int) $id)->unique()->values()->all();
        if (empty($rawIds)) return [];

        $fkTable = $this->getEnrollmentsStudentFkTable();

        $studentsQuery = DB::table('students')
            ->select('id', 'user_id', 'batch_year', 'student_code');

        if ($fkTable === 'students') {
            $studentsQuery->whereIn('id', $rawIds);
        } elseif ($fkTable === 'users') {
            $studentsQuery->whereIn('user_id', $rawIds);
        } else {
            $studentsQuery->whereIn('user_id', $rawIds)->orWhereIn('id', $rawIds);
        }

        $students = $studentsQuery->get();

        $byUserId = $students->whereNotNull('user_id')->keyBy('user_id');
        $byId = $students->keyBy('id');

        $freqByCourse = [];
        foreach ($enrollments as $enr) {
            $cid = (int) $enr->course_id;
            $sid = (int) $enr->student_id;

            if ($fkTable === 'students') {
                $stu = $byId->get($sid);
            } elseif ($fkTable === 'users') {
                $stu = $byUserId->get($sid);
            } else {
                $stu = $byUserId->get($sid) ?? $byId->get($sid);
            }

            if (!$stu) continue;

            $y = $this->extractYearNumFromBatch($stu->batch_year ?? '')
                ?? $this->extractYearNumFromBatch($stu->student_code ?? '');
            if ($y) {
                $freqByCourse[$cid][$y] = ($freqByCourse[$cid][$y] ?? 0) + 1;
            }
        }

        $result = [];
        foreach ($freqByCourse as $cid => $yearCounts) {
            arsort($yearCounts);
            $years = array_map('strval', array_keys($yearCounts));
            sort($years);
            $result[$cid] = [
                'enrolled_years' => $years,
                'primary_year' => (string) array_key_first($yearCounts),
            ];
        }
        return $result;
    }

private function formatCourseItem(Course $course, ?array $yearMeta = null): array
{
    $studentsCount = (int) ($course->students_count ?? $course->enrollments_count ?? 0);
    $enrolledYears = $yearMeta['enrolled_years'] ?? [];
    $primaryYear = $yearMeta['primary_year'] ?? null;

    return [
        'id' => $course->id,
        'course_code' => $course->course_code,
        'course_name' => $course->course_name,
        'credit' => (int) ($course->credit ?? 3),
        'description' => $course->description,
        'year' => $primaryYear ?? $course->year,
        'primary_year' => $primaryYear,
        'enrolled_years' => $enrolledYears,
        'semester' => $course->semester ?? null,
        'department_id' => $course->department_id,
        'department' => $course->department ? [
            'id' => $course->department->id,
            'name' => $course->department->department_name,
            'department_name' => $course->department->department_name,
        ] : null,
        'teacher_id' => $course->teacher_id,
        'students_count' => $studentsCount,
        'enrollments_count' => $studentsCount,
        'lessons_count' => (int) ($course->lessons_count ?? 0),
        'assignments_count' => (int) ($course->assignments_count ?? 0),
        'quizzes_count' => (int) ($course->quizzes_count ?? 0),
        'created_at' => $course->created_at,
        'updated_at' => $course->updated_at,
    ];
}

    /**
     * ✅ Get all courses taught by the logged-in teacher (គាំទ្រការ Login គណនីតែមួយច្រើននាក់ព្រមគ្នាដោយមិនគាំង 500)
     * GET /teacher/courses
     */
    public function index(Request $request)
    {
        try {
            $user = Auth::user();
            if (!$user) {
                return response()->json([
                    'data' => [],
                    'total' => 0,
                    'message' => 'សូមចូលប្រព័ន្ធម្ដងទៀត (Unauthenticated)',
                ], 401);
            }

            $teacher = $this->resolveTeacherRecord($user);
            $teacherIds = $this->getTeacherIds($user);

            if (empty($teacherIds)) {
                return response()->json([
                    'data' => [],
                    'total' => 0,
                    'message' => 'អ្នកមិនមែនជាគ្រូបង្រៀនទេ',
                ], 403);
            }

            $deptFilter = (string) $request->input('department_id', '');
            $searchFilter = trim((string) $request->input('search', ''));

            // ✅ ប្រើ Cache រយៈពេល 5 វិនាទី ការពារករណីគណនីតែមួយ Login ២-៣ នាក់ព្រមគ្នា មិនឱ្យរត់ Query ជាន់គ្នាគាំង Server
            $cacheKey = 'teacher_courses_fast_v3_' . $user->id . '_' . md5($deptFilter . '|' . $searchFilter);

            $payload = Cache::remember($cacheKey, 5, function () use ($user, $teacher, $teacherIds, $deptFilter, $searchFilter) {
                $query = Course::with(['department:id,department_name'])
                    ->withCount([
                       'enrollments as students_count' => function ($q) {
                            $q->where(function ($sub) {
                                $sub->whereNull('status')
                                    ->orWhere('status', '')
                                    ->orWhereNotIn(DB::raw('LOWER(TRIM(status))'), [
                                        'inactive', 'dropped', 'cancelled', 'canceled', 'withdrawn', 'rejected',
                                    ]);
                            });
                        },
                        'lessons',
                        'assignments',
                        'quizzes',
                    ])
                    ->whereIn('teacher_id', $teacherIds);

                if ($deptFilter !== '') {
                    $query->where('department_id', $deptFilter);
                }

                if ($searchFilter !== '') {
                    $query->where(function ($q) use ($searchFilter) {
                        $q->where('course_name', 'LIKE', "%{$searchFilter}%")
                          ->orWhere('course_code', 'LIKE', "%{$searchFilter}%")
                          ->orWhere('description', 'LIKE', "%{$searchFilter}%")
                          ->orWhereHas('department', function ($dq) use ($searchFilter) {
                              $dq->where('department_name', 'LIKE', "%{$searchFilter}%");
                          });
                    });
                }

                $courses = $query->orderBy('course_name')->get();

                $teacherName = $teacher
                    ? trim(($teacher->first_name ?? '') . ' ' . ($teacher->last_name ?? ''))
                    : trim(($user->first_name ?? '') . ' ' . ($user->last_name ?? ''));

                $courseYearsMap = $this->buildCourseYearsMap(
                        $courses->pluck('id')->map(fn ($id) => (int) $id)->all()
                    );
                    $coursesData = $courses->map(
                        fn ($course) => $this->formatCourseItem($course, $courseYearsMap[(int) $course->id] ?? null)
                    )->values()->all();

                return [
                    'data' => $coursesData,
                    'total' => count($coursesData),
                    'teacher_name' => $teacherName,
                    'message' => count($coursesData) > 0
                        ? 'បានទាញយកបញ្ជីមុខវិជ្ជាដោយជោគជ័យ'
                        : 'អ្នកមិនទាន់មានមុខវិជ្ជាបង្រៀននៅឡើយទេ',
                ];
            });

            return response()->json($payload);
        } catch (\Throwable $e) {
            Log::error('Error fetching teacher courses: ' . $e->getMessage());
            return response()->json([
                'data' => [],
                'total' => 0,
                'message' => 'មានបញ្ហាក្នុងការទាញយកទិន្នន័យមុខវិជ្ជា',
                'error_debug' => $e->getMessage(),
            ], 200);
        }
    }

    /**
     * Get course details by ID (only if teacher owns it)
     * GET /teacher/courses/{courseId}
     */
    public function show($courseId)
    {
        try {
            $teacherIds = $this->getTeacherIds();

            if (empty($teacherIds)) {
                return response()->json(['message' => 'អ្នកមិនមានសិទ្ធិទេ'], 403);
            }

            $course = Course::with(['department:id,department_name'])
                ->withCount([
                    'enrollments as students_count' => function ($q) {
                            $q->where(function ($sub) {
                                $sub->whereNull('status')
                                    ->orWhere('status', '')
                                    ->orWhereNotIn(DB::raw('LOWER(TRIM(status))'), [
                                        'inactive', 'dropped', 'cancelled', 'canceled', 'withdrawn', 'rejected',
                                    ]);
                            });
                        },
                    'lessons',
                    'assignments',
                    'quizzes',
                ])
                ->whereIn('teacher_id', $teacherIds)
                ->findOrFail($courseId);

            $yearMap = $this->buildCourseYearsMap([(int) $course->id]);

            return response()->json([
                'data' => $this->formatCourseItem($course, $yearMap[(int) $course->id] ?? null),
                'message' => 'បានទាញយកព័ត៌មានមុខវិជ្ជាដោយជោគជ័យ',
            ]);
        } catch (ModelNotFoundException $e) {
            return response()->json([
                'message' => 'រកមិនឃើញមុខវិជ្ជានេះទេ ឬអ្នកមិនមានសិទ្ធិចូលមើល',
            ], 404);
        } catch (\Throwable $e) {
            Log::error('Error fetching course details: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកទិន្នន័យមុខវិជ្ជា',
            ], 500);
        }
    }

    /**
     * Get course statistics for teacher
     * GET /teacher/courses/stats
     */
    public function getStats()
    {
        try {
            $user = Auth::user();
            $teacher = $this->resolveTeacherRecord($user);
            $teacherIds = $this->getTeacherIds($user);

            if (empty($teacherIds)) {
                return response()->json([
                    'message' => 'អ្នកមិនមែនជាគ្រូបង្រៀនទេ',
                ], 403);
            }

            $courses = Course::select('id', 'credit', 'department_id', 'teacher_id')
                ->whereIn('teacher_id', $teacherIds)
                ->get();

            $totalCourses = $courses->count();
            $totalCredits = (int) $courses->sum('credit');
            $avgCredits = $totalCourses > 0 ? round($totalCredits / $totalCourses, 1) : 0;

            $departmentStats = Department::withCount(['courses' => function ($query) use ($teacherIds) {
                $query->whereIn('teacher_id', $teacherIds);
            }])
                ->having('courses_count', '>', 0)
                ->get()
                ->map(function ($department) {
                    return [
                        'department_id' => $department->id,
                        'department_name' => $department->department_name,
                        'course_count' => (int) $department->courses_count,
                    ];
                })
                ->values();

            $teacherName = $teacher
                ? trim(($teacher->first_name ?? '') . ' ' . ($teacher->last_name ?? ''))
                : trim(($user->first_name ?? '') . ' ' . ($user->last_name ?? ''));

            return response()->json([
                'total_courses' => $totalCourses,
                'total_credits' => $totalCredits,
                'avg_credits' => $avgCredits,
                'department_stats' => $departmentStats,
                'teacher_name' => $teacherName,
                'message' => 'បានទាញយកស្ថិតិមុខវិជ្ជាដោយជោគជ័យ',
            ]);
        } catch (\Throwable $e) {
            Log::error('Error fetching course stats: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកស្ថិតិ',
            ], 500);
        }
    }

    /**
     * Search courses by name or code (only teacher's courses)
     * GET /teacher/courses/search?q=keyword
     */
    public function search(Request $request)
    {
        try {
            $keyword = trim((string) ($request->query('q') ?? $request->query('search') ?? ''));
            $teacherIds = $this->getTeacherIds();

            if (empty($teacherIds)) {
                return response()->json(['message' => 'អ្នកមិនមានសិទ្ធិទេ'], 403);
            }

            if ($keyword === '') {
                return $this->index($request);
            }

            $courses = Course::with(['department:id,department_name'])
                ->withCount([
                   'enrollments as students_count' => function ($q) {
                            $q->where(function ($sub) {
                                $sub->whereNull('status')
                                    ->orWhere('status', '')
                                    ->orWhereNotIn(DB::raw('LOWER(TRIM(status))'), [
                                        'inactive', 'dropped', 'cancelled', 'canceled', 'withdrawn', 'rejected',
                                    ]);
                            });
                        },
                    'lessons',
                    'assignments',
                    'quizzes',
                ])
                ->whereIn('teacher_id', $teacherIds)
                ->where(function ($query) use ($keyword) {
                    $query->where('course_name', 'LIKE', "%{$keyword}%")
                          ->orWhere('course_code', 'LIKE', "%{$keyword}%")
                          ->orWhere('description', 'LIKE', "%{$keyword}%")
                          ->orWhereHas('department', function ($q) use ($keyword) {
                              $q->where('department_name', 'LIKE', "%{$keyword}%");
                          });
                })
                ->orderBy('course_name')
                ->get();

           $courseYearsMap = $this->buildCourseYearsMap(
                $courses->pluck('id')->map(fn ($id) => (int) $id)->all()
            );
            $coursesData = $courses->map(
                fn ($course) => $this->formatCourseItem($course, $courseYearsMap[(int) $course->id] ?? null)
            );

            return response()->json([
                'data' => $coursesData->values()->all(),
                'keyword' => $keyword,
                'total' => $coursesData->count(),
                'message' => 'បានស្វែងរកមុខវិជ្ជាដោយជោគជ័យ',
            ]);
        } catch (\Throwable $e) {
            Log::error('Error searching courses: ' . $e->getMessage());
            return response()->json([
                'data' => [],
                'total' => 0,
                'message' => 'មានបញ្ហាក្នុងការស្វែងរកមុខវិជ្ជា',
                'error_debug' => $e->getMessage(),
            ], 200);
        }
    }
}