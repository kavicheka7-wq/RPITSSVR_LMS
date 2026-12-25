<?php
// app/Http/Controllers/Api/CourseController.php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Course;
use App\Models\Department;
use App\Models\Teacher;
use App\Models\User;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class CourseController extends Controller
{


/**
     * ✅ ពិនិត្យ Foreign Key របស់តារាង courses.teacher_id ដោយស្វ័យប្រវត្តិ (Cache 24 ម៉ោង)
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
    /**
     * ✅ ផ្គូផ្គង និងបំពេញព័ត៌មានគ្រូបង្រៀនសម្រាប់បញ្ជីមុខវិជ្ជា ក្នុងល្បឿនលឿនបំផុត (O(1) Map Lookup ដោយមិនទាញ Base64 ធំៗឱ្យយឺត API)
     */
    private function attachTeacherDetailsToCollection($courses)
    {
        $collection = collect($courses);
        if ($collection->isEmpty()) {
            return $courses;
        }

        $teacherIds = $collection->pluck('teacher_id')->filter()->unique()->values()->all();
        if (empty($teacherIds)) {
            return $courses;
        }

        $teachersById = Teacher::whereIn('id', $teacherIds)
            ->orWhereIn('user_id', $teacherIds)
            ->select([
                'id',
                'user_id',
                'teacher_code',
                'first_name',
                'last_name',
                'email',
                'phone',
                'department_id',
                'specialization',
            ])
            ->get();

        $mapById = $teachersById->keyBy('id');
        $mapByUserId = $teachersById->whereNotNull('user_id')->keyBy('user_id');

        $userIdsToFetch = $teachersById->pluck('user_id')
            ->merge($teacherIds)
            ->filter()
            ->unique()
            ->values()
            ->all();

        $usersMap = !empty($userIdsToFetch)
            ? User::whereIn('id', $userIdsToFetch)
                ->select(['id', 'first_name', 'last_name', 'email', 'phone'])
                ->get()
                ->keyBy('id')
            : collect();

       $fkTable = $this->getCoursesTeacherFkTable();

        foreach ($collection as $course) {
            $tid = $course->teacher_id;

            if ($fkTable === 'teachers') {
                $tProfile = $mapById->get($tid) ?? $mapByUserId->get($tid);
                $uProfile = $tProfile?->user_id
                    ? $usersMap->get($tProfile->user_id)
                    : $usersMap->get($tid);
            } else {
                $tProfile = $mapByUserId->get($tid);
                $uProfile = $usersMap->get($tid);

                if (!$tProfile && !$uProfile) {
                    $tProfile = $mapById->get($tid);
                    $uProfile = $tProfile?->user_id
                        ? $usersMap->get($tProfile->user_id)
                        : null;
                }
            }

            if (!$tProfile && !$uProfile) {
                continue;
            }

            $firstName = trim((string) ($tProfile->first_name ?? $uProfile->first_name ?? ''));
            $lastName = trim((string) ($tProfile->last_name ?? $uProfile->last_name ?? ''));
            $fullName = trim($firstName . ' ' . $lastName) ?: ($tProfile->email ?? $uProfile->email ?? '');

            $teacherObject = $tProfile ? clone $tProfile : clone $uProfile;
            $teacherObject->first_name = $firstName;
            $teacherObject->last_name = $lastName;
            $teacherObject->name = $fullName;
            $teacherObject->full_name = $fullName;

            $course->setRelation('teacher', $teacherObject);
            $course->setAttribute('teacher_profile', $teacherObject);
            $course->setAttribute('teacher_name', $fullName);
        }

        return $courses;
    }

    /**
     * កំណត់យក teacher_id ដែលត្រឹមត្រូវ ទោះបីជា Frontend បញ្ជូន teachers.id ឬ users.id មកក៏ដោយ
     * និងការពារកំហុស SQLSTATE[23000] 1452 Foreign Key Constraint (courses_teacher_id_foreign -> users.id)
     */
    private function resolveValidTeacherId($rawTeacherId, $teacherRecordId = null): ?int
    {
        if (empty($rawTeacherId) && empty($teacherRecordId)) {
            return null;
        }

        $fkTable = $this->getCoursesTeacherFkTable();

        // ១. បើ Frontend ផ្ញើ teacher_record_id (teachers.id) មកច្បាស់ ឱ្យចាប់ចំជួរគ្រូនោះតែម្ដង
        $teacherRow = null;
        if (!empty($teacherRecordId)) {
            $teacherRow = Teacher::find($teacherRecordId);
        }

        if (!$teacherRow && !empty($rawTeacherId)) {
            if ($fkTable === 'teachers') {
                $teacherRow = Teacher::find($rawTeacherId)
                    ?? Teacher::where('user_id', $rawTeacherId)->first();
            } else {
                $teacherRow = Teacher::where('user_id', $rawTeacherId)->first()
                    ?? Teacher::find($rawTeacherId);
            }
        }

        if ($teacherRow) {
            if ($fkTable === 'teachers') {
                return (int) $teacherRow->id;
            }

            $linkedUser = !empty($teacherRow->user_id)
                ? User::find($teacherRow->user_id)
                : null;
            $teacherEmail = strtolower(trim((string) ($teacherRow->email ?? '')));

            // ✅ បើ user_id ចាស់ភ្ជាប់ច្រឡំទៅ User ដែលមានអ៊ីមែលផ្សេង ឱ្យរកតាមអ៊ីមែលពិតរបស់គ្រូវិញ
            if ($linkedUser && $teacherEmail !== '') {
                $linkedEmail = strtolower(trim((string) ($linkedUser->email ?? '')));
                if ($linkedEmail !== '' && $linkedEmail !== $teacherEmail) {
                    $linkedUser = null;
                }
            }

            if (!$linkedUser && $teacherEmail !== '') {
                $linkedUser = User::whereRaw('LOWER(TRIM(email)) = ?', [$teacherEmail])->first();
            }

            if (!$linkedUser) {
                $linkedUser = User::create([
                    'role_id'    => $teacherRow->role_id ?? 2,
                    'first_name' => $teacherRow->first_name ?? 'Teacher',
                    'last_name'  => $teacherRow->last_name ?? '',
                    'email'      => $teacherEmail ?: ('teacher_' . $teacherRow->id . '_' . time() . '@lms.local'),
                    'password'   => !empty($teacherRow->password) ? $teacherRow->password : Hash::make('12345678'),
                    'phone'      => $teacherRow->phone ?? null,
                    'gender'     => $teacherRow->gender ?? null,
                    'status'     => 'active',
                ]);
            }

            if ($linkedUser && (int) $teacherRow->user_id !== (int) $linkedUser->id) {
                $teacherRow->user_id = $linkedUser->id;
                $teacherRow->saveQuietly();
            }

            return $linkedUser ? (int) $linkedUser->id : (int) $teacherRow->id;
        }

        $userRow = User::find($rawTeacherId);
        if ($userRow) {
            return (int) $userRow->id;
        }

        return null;
    }

    /**
     * Display a listing of all courses with pagination and search
     * GET /admin/courses
     */
    public function index(Request $request)
    {
        try {
            $query = Course::with([
                'department:id,department_name',
            ])
                ->withCount('enrollments')
                ->select([
                    'id',
                    'course_code',
                    'course_name',
                    'credit',
                    'description',
                    'department_id',
                    'teacher_id',
                    'created_at',
                ]);

            if ($request->filled('department_id')) {
                $query->where('department_id', $request->department_id);
            }

            if ($request->filled('teacher_id')) {
            $tid = $request->teacher_id;
            $matchedTeacher = Teacher::where('user_id', $tid)->first(['id', 'user_id'])
                ?? Teacher::find($tid, ['id', 'user_id']);
            $resolvedTid = $matchedTeacher?->user_id ?: $tid;
            $query->where('teacher_id', $resolvedTid);
        }
            if ($request->filled('search')) {
                $search = trim($request->search);
                $matchedTeacherIds = Teacher::where('first_name', 'like', "%{$search}%")
                    ->orWhere('last_name', 'like', "%{$search}%")
                    ->orWhere(DB::raw("CONCAT(first_name, ' ', last_name)"), 'like', "%{$search}%")
                    ->orWhere(DB::raw("CONCAT(last_name, ' ', first_name)"), 'like', "%{$search}%")
                    ->get(['id', 'user_id']);

              $tIds = $matchedTeacherIds
                ->map(fn ($t) => $t->user_id ?: $t->id)
                ->filter()
                ->unique()
                ->values()
                ->all();

                $query->where(function ($q) use ($search, $tIds) {
                    $q->where('course_name', 'like', "%{$search}%")
                      ->orWhere('course_code', 'like', "%{$search}%")
                      ->orWhere('description', 'like', "%{$search}%")
                      ->orWhereHas('department', function ($dq) use ($search) {
                          $dq->where('department_name', 'like', "%{$search}%");
                      });

                    if (!empty($tIds)) {
                        $q->orWhereIn('teacher_id', $tIds);
                    }
                });
            }

            if ($request->boolean('all')) {
                $courses = $query->orderBy('course_name')->get();
                $this->attachTeacherDetailsToCollection($courses);

                return response()->json([
                    'data' => $courses,
                    'message' => 'បានទាញយកបញ្ជីមុខវិជ្ជាទាំងអស់ដោយជោគជ័យ',
                ]);
            }

            $perPage = max(1, min(200, (int) ($request->per_page ?? 200)));
            $courses = $query->orderBy('id', 'desc')->paginate($perPage);

            $items = $courses->items();
            $this->attachTeacherDetailsToCollection($items);

            return response()->json([
                'data' => $items,
                'meta' => [
                    'current_page' => $courses->currentPage(),
                    'last_page' => $courses->lastPage(),
                    'per_page' => $courses->perPage(),
                    'total' => $courses->total(),
                ],
                'message' => 'បានទាញយកបញ្ជីមុខវិជ្ជាដោយជោគជ័យ',
            ]);
        } catch (\Exception $e) {
            Log::error('Error fetching courses: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកទិន្នន័យមុខវិជ្ជា',
            ], 500);
        }
    }

    /**
     * Store a newly created course
     * POST /admin/courses
     */
    public function store(Request $request)
    {
        try {
            $rules = [
                'course_code' => 'required|string|max:50|unique:courses,course_code',
                'course_name' => 'required|string|max:255',
                'credit' => 'required|integer|min:1|max:6',
                'description' => 'nullable|string',
                'department_id' => 'required|exists:departments,id',
                'teacher_id' => 'required',
            ];

            $validated = $request->validate($rules);

           $resolvedTeacherId = $this->resolveValidTeacherId(
                $validated['teacher_id'],
                $request->input('teacher_record_id')
            );

            $validated['course_code'] = trim($validated['course_code']);
            $validated['course_name'] = trim($validated['course_name']);
            $validated['teacher_id'] = $resolvedTeacherId;

            $course = Course::create($validated);
            $course->load(['department:id,department_name']);
            $this->attachTeacherDetailsToCollection([$course]);

            Cache::forget('admin_dashboard_stats');
            Cache::forget('admin_overview_report');
            Cache::forget('admin_course_stats');
            if ($course->teacher_id) {
                Cache::forget('teacher_dashboard_v2_' . $course->teacher_id);
            }

            return response()->json([
                'message' => 'បានបង្កើតមុខវិជ្ជាដោយជោគជ័យ',
                'data' => $course,
            ], 201);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Exception $e) {
            Log::error('Course store error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការបង្កើតមុខវិជ្ជា: ' . $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Display the specified course
     * GET /admin/courses/{course}
     */
    public function show(Course $course)
    {
        try {
            $course->load(['department:id,department_name']);
            $this->attachTeacherDetailsToCollection([$course]);

            return response()->json([
                'data' => $course,
                'message' => 'បានទាញយកទិន្នន័យមុខវិជ្ជាដោយជោគជ័យ',
            ]);
        } catch (\Exception $e) {
            Log::error('Error fetching course: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកទិន្នន័យមុខវិជ្ជា',
            ], 500);
        }
    }

    /**
     * Update the specified course
     * PUT /admin/courses/{course}
     */
    public function update(Request $request, Course $course)
    {
        try {
            $rules = [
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
                'teacher_id' => 'required',
            ];

            $validated = $request->validate($rules);

           $resolvedTeacherId = $this->resolveValidTeacherId(
                $validated['teacher_id'],
                $request->input('teacher_record_id')
            );

            $oldTeacherId = $course->teacher_id;

            $validated['course_code'] = trim($validated['course_code']);
            $validated['course_name'] = trim($validated['course_name']);
            $validated['teacher_id'] = $resolvedTeacherId;

            $course->update($validated);

            Cache::forget('admin_dashboard_stats');
            Cache::forget('admin_overview_report');
            Cache::forget('admin_course_stats');
            if ($oldTeacherId) {
                Cache::forget('teacher_dashboard_v2_' . $oldTeacherId);
            }
            if ($course->teacher_id && $course->teacher_id !== $oldTeacherId) {
                Cache::forget('teacher_dashboard_v2_' . $course->teacher_id);
            }

            $freshCourse = $course->fresh(['department:id,department_name']);
            $this->attachTeacherDetailsToCollection([$freshCourse]);

            return response()->json([
                'message' => 'បានកែប្រែមុខវិជ្ជាដោយជោគជ័យ',
                'data' => $freshCourse,
            ]);
        } catch (ValidationException $e) {
            return response()->json([
                'message' => 'សូមពិនិត្យទិន្នន័យដែលបានបញ្ចូល',
                'errors' => $e->errors(),
            ], 422);
        } catch (\Exception $e) {
            Log::error('Course update error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការកែប្រែមុខវិជ្ជា: ' . $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Remove the specified course
     * DELETE /admin/courses/{course}
     */
    public function destroy($id)
    {
        try {
            $course = Course::find($id);
            if (!$course) {
                return response()->json([
                    'message' => 'រកមិនឃើញមុខវិជ្ជានេះទេ',
                ], 404);
            }

            $courseId = $course->id;
            $courseName = $course->course_name;
            $teacherId = $course->teacher_id;

            // ✅ ឆែកលឿនដូច DepartmentController៖ បើមុខវិជ្ជាមានទិន្នន័យសិក្សាជាប់ មិនអនុញ្ញាតឱ្យលុបទេ
            $hasRelatedData = DB::table('enrollments')->where('course_id', $courseId)->exists()
                || DB::table('lessons')->where('course_id', $courseId)->exists()
                || DB::table('assignments')->where('course_id', $courseId)->exists()
                || DB::table('quizzes')->where('course_id', $courseId)->exists()
                || DB::table('attendances')->where('course_id', $courseId)->exists()
                || DB::table('grades')->where('course_id', $courseId)->exists();

            if ($hasRelatedData) {
                return response()->json([
                    'message' => 'មិនអាចលុបមុខវិជ្ជាដែលមានសិស្សចុះឈ្មោះ មេរៀន កិច្ចការ ឬពិន្ទុបានទេ',
                ], 400);
            }

            $course->delete();

            Cache::forget('admin_dashboard_stats');
            Cache::forget('admin_overview_report');
            Cache::forget('admin_course_stats');
            if ($teacherId) {
                Cache::forget('teacher_dashboard_v2_' . $teacherId);
            }

            return response()->json([
                'message' => "បានលុបមុខវិជ្ជា '{$courseName}' ដោយជោគជ័យ",
            ]);
        } catch (\Illuminate\Database\QueryException $e) {
            Log::error('Course delete constraint error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មិនអាចលុបមុខវិជ្ជានេះបានទេ ដោយសារនៅជាប់ទិន្នន័យពាក់ព័ន្ធក្នុងប្រព័ន្ធ',
            ], 400);
        } catch (\Throwable $e) {
            Log::error('Course delete error: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការលុបមុខវិជ្ជា',
            ], 500);
        }
    }

    /**
     * Get courses by department
     * GET /admin/courses/department/{departmentId}
     */
    public function getCoursesByDepartment($departmentId)
    {
        try {
            $department = Department::findOrFail($departmentId);

            $courses = Course::withCount('enrollments')
                ->where('department_id', $departmentId)
                ->orderBy('course_name')
                ->get();

            $this->attachTeacherDetailsToCollection($courses);

            return response()->json([
                'data' => $courses,
                'department' => $department->department_name,
                'message' => 'បានទាញយកមុខវិជ្ជាតាមជំនាញដោយជោគជ័យ',
            ]);
        } catch (ModelNotFoundException $e) {
            return response()->json([
                'message' => 'រកមិនឃើញដេប៉ាតឺម៉ង់នេះទេ',
            ], 404);
        } catch (\Exception $e) {
            Log::error('Error fetching courses by department: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកទិន្នន័យ',
            ], 500);
        }
    }

    /**
     * Get courses by teacher
     * GET /admin/courses/teacher/{teacherId}
     */
    public function getCoursesByTeacher($teacherId)
    {
        try {
            $teacher = Teacher::where('user_id', $teacherId)->first()
                ?? Teacher::find($teacherId);

            $userTeacher = !$teacher ? User::find($teacherId) : null;

            if (!$teacher && !$userTeacher) {
                return response()->json([
                    'message' => 'រកមិនឃើញគ្រូបង្រៀននេះទេ',
                ], 404);
            }

            $resolvedTid = $teacher?->user_id ?? $userTeacher?->id ?? $teacher?->id ?? $teacherId;

            $courses = Course::with(['department:id,department_name'])
                ->withCount('enrollments')
                ->where('teacher_id', $resolvedTid)
                ->orderBy('course_name')
                ->get();

            $this->attachTeacherDetailsToCollection($courses);

            $teacherName = $teacher
                ? trim($teacher->first_name . ' ' . $teacher->last_name)
                : trim(($userTeacher->first_name ?? '') . ' ' . ($userTeacher->last_name ?? ''));

            return response()->json([
                'data' => $courses,
                'teacher' => $teacherName,
                'message' => 'បានទាញយកមុខវិជ្ជាតាមគ្រូបង្រៀនដោយជោគជ័យ',
            ]);
        } catch (\Exception $e) {
            Log::error('Error fetching courses by teacher: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកទិន្នន័យ',
            ], 500);
        }
    }

    /**
     * Get course statistics
     * GET /admin/courses/stats
     */
    public function getStats()
    {
        try {
            $stats = Cache::remember('admin_course_stats', 300, function () {
                return [
                    'total_courses' => Course::count(),
                    'total_departments' => Department::count(),
                    'courses_by_department' => Department::withCount('courses')
                        ->orderBy('courses_count', 'desc')
                        ->get()
                        ->map(function ($dept) {
                            return [
                                'department_name' => $dept->department_name,
                                'total_courses' => (int) $dept->courses_count,
                            ];
                        }),
                    'total_credits' => (int) Course::sum('credit'),
                    'avg_credits' => round((float) (Course::avg('credit') ?? 0), 1),
                ];
            });

            return response()->json([
                'data' => $stats,
                'message' => 'បានទាញយកស្ថិតិមុខវិជ្ជាដោយជោគជ័យ',
            ]);
        } catch (\Exception $e) {
            Log::error('Error fetching course stats: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការទាញយកស្ថិតិ',
            ], 500);
        }
    }

    /**
     * Search courses
     * GET /admin/courses/search?q=keyword
     */
    public function search(Request $request)
    {
        try {
            $keyword = trim((string) $request->query('q', ''));

            if ($keyword === '') {
                return $this->index($request);
            }

            $perPage = max(1, min(200, (int) ($request->per_page ?? 200)));

            $courses = Course::with(['department:id,department_name'])
                ->withCount('enrollments')
                ->where(function ($q) use ($keyword) {
                    $q->where('course_name', 'LIKE', "%{$keyword}%")
                      ->orWhere('course_code', 'LIKE', "%{$keyword}%")
                      ->orWhere('description', 'LIKE', "%{$keyword}%")
                      ->orWhereHas('department', function ($query) use ($keyword) {
                          $query->where('department_name', 'LIKE', "%{$keyword}%");
                      });
                })
                ->orderBy('course_name')
                ->paginate($perPage);

            $items = $courses->items();
            $this->attachTeacherDetailsToCollection($items);

            return response()->json([
                'data' => $items,
                'keyword' => $keyword,
                'meta' => [
                    'current_page' => $courses->currentPage(),
                    'last_page' => $courses->lastPage(),
                    'per_page' => $courses->perPage(),
                    'total' => $courses->total(),
                ],
                'message' => 'បានស្វែងរកមុខវិជ្ជាដោយជោគជ័យ',
            ]);
        } catch (\Exception $e) {
            Log::error('Error searching courses: ' . $e->getMessage());
            return response()->json([
                'message' => 'មានបញ្ហាក្នុងការស្វែងរកមុខវិជ្ជា',
            ], 500);
        }
    }
}