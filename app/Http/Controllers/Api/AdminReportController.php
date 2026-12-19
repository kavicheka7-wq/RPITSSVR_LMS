<?php
// app/Http/Controllers/Api/AdminReportController.php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Assignment;
use App\Models\Attendance;
use App\Models\Course;
use App\Models\Department;
use App\Models\Enrollment;
use App\Models\Grade;
use App\Models\Lesson;
use App\Models\Student;
use App\Models\Teacher;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class AdminReportController extends Controller
{
    /**
     * GET /admin/reports/overview
     */
    public function overview()
    {
        try {
            $payload = Cache::remember('admin_overview_report', 5, function () {
                $totalStudents = Student::count();
                $totalEnrollments = Enrollment::count();
                $totalTeachers = Teacher::count();
                $totalDepartments = Department::count();
                $totalCourses = Course::count();
                $totalLessons = Lesson::count();
                $totalAssignments = Assignment::count();

                $attStats = Attendance::selectRaw("
                    COUNT(*) as total_records,
                    SUM(CASE WHEN LOWER(status) = 'present' THEN 1 ELSE 0 END) as total_present,
                    SUM(CASE WHEN LOWER(status) = 'late' THEN 1 ELSE 0 END) as total_late,
                    SUM(CASE WHEN LOWER(status) IN ('permission', 'excused', 'leave') THEN 1 ELSE 0 END) as total_permission
                ")->first();

                $totalAtt = (int) ($attStats->total_records ?? 0);
                $effective = (int) ($attStats->total_present ?? 0)
                    + (int) ($attStats->total_late ?? 0)
                    + ((int) ($attStats->total_permission ?? 0) * 0.5);
                $overallAttendanceRate = $totalAtt > 0
                    ? min(100, round(($effective / $totalAtt) * 100, 1))
                    : 0;

                $deptCols = ['id', 'department_name'];
                if (Schema::hasColumn('departments', 'department_code')) {
                    $deptCols[] = 'department_code';
                }

                $depts = DB::table('departments')
                    ->select($deptCols)
                    ->orderBy('department_name')
                    ->get();

                $stuByDept = DB::table('students')
                    ->selectRaw('department_id, COUNT(*) as cnt')
                    ->groupBy('department_id')
                    ->pluck('cnt', 'department_id');

                $tchByDept = DB::table('teachers')
                    ->selectRaw('department_id, COUNT(*) as cnt')
                    ->groupBy('department_id')
                    ->pluck('cnt', 'department_id');

                $crsByDept = DB::table('courses')
                    ->selectRaw('department_id, COUNT(*) as cnt')
                    ->groupBy('department_id')
                    ->pluck('cnt', 'department_id');

                $departmentDistribution = $depts->map(function ($dept) use ($stuByDept, $tchByDept, $crsByDept) {
                    return [
                        'id' => $dept->id,
                        'department_name' => $dept->department_name,
                        'department_code' => $dept->department_code ?? null,
                        'students_count' => (int) ($stuByDept[$dept->id] ?? 0),
                        'teachers_count' => (int) ($tchByDept[$dept->id] ?? 0),
                        'courses_count' => (int) ($crsByDept[$dept->id] ?? 0),
                    ];
                })->values()->all();

                $hasEnrolledDate = Schema::hasColumn('enrollments', 'enrolled_date');
                $hasCreatedAt = Schema::hasColumn('enrollments', 'created_at');
                $enrollmentTrend = [];

                if ($hasEnrolledDate || $hasCreatedAt) {
                    $dateExpr = ($hasEnrolledDate && $hasCreatedAt)
                        ? 'COALESCE(enrolled_date, created_at)'
                        : ($hasEnrolledDate ? 'enrolled_date' : 'created_at');

                    $sixMonthsAgo = now('Asia/Phnom_Penh')->subMonths(5)->startOfMonth()->toDateTimeString();

                    $enrollmentTrend = DB::table('enrollments')
                        ->selectRaw("DATE_FORMAT({$dateExpr}, '%Y-%m') as month, COUNT(*) as count")
                        ->whereRaw("{$dateExpr} >= ?", [$sixMonthsAgo])
                        ->groupByRaw("DATE_FORMAT({$dateExpr}, '%Y-%m')")
                        ->orderBy('month')
                        ->get()
                        ->map(fn ($row) => [
                            'month' => $row->month,
                            'count' => (int) $row->count,
                        ])
                        ->values()
                        ->all();
                }

                return [
                    'stats' => [
                        'total_students' => $totalStudents,
                        'total_enrollments' => $totalEnrollments,
                        'total_teachers' => $totalTeachers,
                        'total_departments' => $totalDepartments,
                        'total_courses' => $totalCourses,
                        'total_lessons' => $totalLessons,
                        'overall_attendance_rate' => $overallAttendanceRate,
                        'total_assignments' => $totalAssignments,
                    ],
                    'department_distribution' => $departmentDistribution,
                    'enrollment_trend' => $enrollmentTrend,
                ];
            });

            return response()->json($payload);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::error('AdminReport overview error: ' . $e->getMessage());
            return response()->json([
                'message' => 'Failed to load overview report',
                'error' => $e->getMessage(),
                'line' => $e->getLine(),
            ], 500);
        }
    }

    /**
     * GET /admin/reports/enrollments
     */
    public function enrollments(Request $request)
    {
        $perPage = max(1, min(500, (int) $request->input('per_page', 200)));
        $hasEnrolledDate = Schema::hasColumn('enrollments', 'enrolled_date');

        $query = Enrollment::query()
            ->leftJoin('courses', 'enrollments.course_id', '=', 'courses.id')
            ->leftJoin('departments', 'courses.department_id', '=', 'departments.id')
            ->leftJoin('users', 'enrollments.student_id', '=', 'users.id');

        if ($request->filled('department_id')) {
            $query->where('courses.department_id', $request->department_id);
        }

        if ($request->filled('course_id')) {
            $query->where('enrollments.course_id', $request->course_id);
        }

        if ($request->filled('status')) {
            $query->whereRaw("LOWER(COALESCE(NULLIF(enrollments.status, ''), 'active')) = ?", [
                strtolower(trim($request->status)),
            ]);
        }

        if ($request->filled('search')) {
            $search = trim($request->search);
            $matchedStudentIds = Student::where('student_code', 'like', "%{$search}%")
                ->orWhere('first_name', 'like', "%{$search}%")
                ->orWhere('last_name', 'like', "%{$search}%")
                ->orWhere(DB::raw("CONCAT(COALESCE(last_name, ''), ' ', COALESCE(first_name, ''))"), 'like', "%{$search}%")
                ->orWhere(DB::raw("CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))"), 'like', "%{$search}%")
                ->get(['id', 'user_id'])
                ->flatMap(fn ($s) => array_filter([$s->id, $s->user_id]))
                ->unique()
                ->values()
                ->all();

            $query->where(function ($q) use ($search, $matchedStudentIds) {
                $q->where('users.first_name', 'like', "%{$search}%")
                    ->orWhere('users.last_name', 'like', "%{$search}%")
                    ->orWhere(DB::raw("CONCAT(COALESCE(users.last_name, ''), ' ', COALESCE(users.first_name, ''))"), 'like', "%{$search}%")
                    ->orWhere(DB::raw("CONCAT(COALESCE(users.first_name, ''), ' ', COALESCE(users.last_name, ''))"), 'like', "%{$search}%")
                    ->orWhere('courses.course_name', 'like', "%{$search}%")
                    ->orWhere('courses.course_code', 'like', "%{$search}%");

                if (!empty($matchedStudentIds)) {
                    $q->orWhereIn('enrollments.student_id', $matchedStudentIds);
                }
            });
        }

        $summaryRow = (clone $query)->selectRaw("
            COUNT(enrollments.id) as total,
            SUM(CASE WHEN LOWER(COALESCE(NULLIF(enrollments.status, ''), 'active')) = 'active' THEN 1 ELSE 0 END) as active,
            SUM(CASE WHEN LOWER(COALESCE(enrollments.status, '')) = 'completed' THEN 1 ELSE 0 END) as completed,
            SUM(CASE WHEN LOWER(COALESCE(enrollments.status, '')) = 'dropped' THEN 1 ELSE 0 END) as dropped
        ")->first();

        $dateSelect = $hasEnrolledDate
            ? DB::raw('COALESCE(enrollments.enrolled_date, enrollments.created_at) as enrolled_date')
            : 'enrollments.created_at as enrolled_date';

        $paginated = $query
            ->select([
                'enrollments.id',
                'enrollments.student_id',
                'enrollments.course_id',
                DB::raw("COALESCE(NULLIF(enrollments.status, ''), 'active') as status"),
                $dateSelect,
                'courses.course_name',
                'courses.course_code',
                'departments.department_name',
                'users.first_name as user_first_name',
                'users.last_name as user_last_name',
                'users.gender as user_gender',
            ])
            ->orderByDesc('enrollments.id')
            ->paginate($perPage);

        $pageStudentIds = collect($paginated->items())->pluck('student_id')->filter()->unique()->values()->all();
        $studentProfiles = !empty($pageStudentIds)
            ? Student::select('id', 'user_id', 'student_code', 'first_name', 'last_name', 'gender')
                ->whereIn('user_id', $pageStudentIds)
                ->orWhereIn('id', $pageStudentIds)
                ->get()
            : collect();
        $stuByUserId = $studentProfiles->whereNotNull('user_id')->keyBy('user_id');
        $stuById = $studentProfiles->keyBy('id');

        $rows = collect($paginated->items())->map(function ($row) use ($stuByUserId, $stuById) {
            $prof = $stuByUserId->get($row->student_id) ?? $stuById->get($row->student_id);
            $lastName = $prof?->last_name ?: ($row->user_last_name ?? '');
            $firstName = $prof?->first_name ?: ($row->user_first_name ?? '');
            $fullName = trim($lastName . ' ' . $firstName);

            return [
                'id' => $row->id,
                'student_code' => $prof?->student_code ?: ('STU' . str_pad((string) $row->student_id, 3, '0', STR_PAD_LEFT)),
                'student_name' => $fullName !== '' ? $fullName : '—',
                'gender' => $prof?->gender ?: ($row->user_gender ?? ''),
                'course_name' => $row->course_name ?: '—',
                'course_code' => $row->course_code ?: '',
                'department_name' => $row->department_name ?: '—',
                'enrolled_date' => $row->enrolled_date ? substr((string) $row->enrolled_date, 0, 10) : null,
                'status' => strtolower($row->status ?: 'active'),
            ];
        })->values()->all();

        return response()->json([
            'summary' => [
                'total' => (int) ($summaryRow->total ?? 0),
                'active' => (int) ($summaryRow->active ?? 0),
                'completed' => (int) ($summaryRow->completed ?? 0),
                'dropped' => (int) ($summaryRow->dropped ?? 0),
            ],
            'data' => $rows,
            'meta' => [
                'current_page' => $paginated->currentPage(),
                'last_page' => $paginated->lastPage(),
                'per_page' => $paginated->perPage(),
                'total' => $paginated->total(),
            ],
        ]);
    }

    /**
     * GET /admin/reports/attendance
     */
    public function attendance(Request $request)
    {
        $coursesQuery = Course::select('id', 'course_code', 'course_name', 'department_id', 'teacher_id');

        if ($request->filled('department_id')) {
            $coursesQuery->where('department_id', $request->department_id);
        }

        if ($request->filled('course_id')) {
            $coursesQuery->where('id', $request->course_id);
        }

        $courses = $coursesQuery->orderBy('course_name')->get();
        $courseIds = $courses->pluck('id')->all();

        $attQuery = Attendance::query();
        if (!empty($courseIds)) {
            $attQuery->whereIn('course_id', $courseIds);
        } else {
            $attQuery->whereRaw('1 = 0');
        }

        if ($request->filled('date_from')) {
            $attQuery->whereDate('attendance_date', '>=', $request->date_from);
        }

        if ($request->filled('date_to')) {
            $attQuery->whereDate('attendance_date', '<=', $request->date_to);
        }

        $perCourseStats = $attQuery
            ->selectRaw("
                course_id,
                COUNT(*) as total,
                SUM(CASE WHEN LOWER(status) = 'present' THEN 1 ELSE 0 END) as present,
                SUM(CASE WHEN LOWER(status) = 'absent' THEN 1 ELSE 0 END) as absent,
                SUM(CASE WHEN LOWER(status) IN ('permission', 'excused', 'leave') THEN 1 ELSE 0 END) as permission,
                SUM(CASE WHEN LOWER(status) = 'late' THEN 1 ELSE 0 END) as late
            ")
            ->groupBy('course_id')
            ->get()
            ->keyBy('course_id');

        $teacherIds = $courses->pluck('teacher_id')->filter()->unique()->values()->all();
        $teachers = !empty($teacherIds)
            ? Teacher::select('id', 'user_id', 'first_name', 'last_name')
                ->whereIn('id', $teacherIds)
                ->orWhereIn('user_id', $teacherIds)
                ->get()
            : collect();
        $teachersById = $teachers->keyBy('id');
        $teachersByUserId = $teachers->whereNotNull('user_id')->keyBy('user_id');

        $usersById = !empty($teacherIds)
            ? User::select('id', 'first_name', 'last_name')
                ->whereIn('id', $teacherIds)
                ->get()
                ->keyBy('id')
            : collect();

        $totalRecords = 0;
        $totalPresent = 0;
        $totalAbsent = 0;
        $totalPermission = 0;
        $totalLate = 0;

        $courseBreakdown = $courses->map(function ($course) use (
            $perCourseStats,
            $teachersById,
            $teachersByUserId,
            $usersById,
            &$totalRecords,
            &$totalPresent,
            &$totalAbsent,
            &$totalPermission,
            &$totalLate
        ) {
            $st = $perCourseStats->get($course->id);
            $total = (int) ($st->total ?? 0);
            $present = (int) ($st->present ?? 0);
            $absent = (int) ($st->absent ?? 0);
            $permission = (int) ($st->permission ?? 0);
            $late = (int) ($st->late ?? 0);

            $totalRecords += $total;
            $totalPresent += $present;
            $totalAbsent += $absent;
            $totalPermission += $permission;
            $totalLate += $late;

            $effective = $present + $late + ($permission * 0.5);
            $rate = $total > 0 ? min(100, (int) round(($effective / $total) * 100)) : 0;

            $tObj = $teachersById->get($course->teacher_id)
                ?? $teachersByUserId->get($course->teacher_id)
                ?? $usersById->get($course->teacher_id);
            $teacherName = $tObj
                ? trim(($tObj->last_name ?? '') . ' ' . ($tObj->first_name ?? ''))
                : '—';

            return [
                'course_id' => $course->id,
                'course_code' => $course->course_code,
                'course_name' => $course->course_name,
                'teacher_name' => $teacherName !== '' ? $teacherName : '—',
                'total' => $total,
                'present' => $present,
                'absent' => $absent,
                'permission' => $permission,
                'late' => $late,
                'rate' => $rate,
            ];
        })->values()->all();

        $overallEffective = $totalPresent + $totalLate + ($totalPermission * 0.5);
        $overallRate = $totalRecords > 0
            ? min(100, (int) round(($overallEffective / $totalRecords) * 100))
            : 0;

        return response()->json([
            'summary' => [
                'total_records' => $totalRecords,
                'present' => $totalPresent,
                'absent' => $totalAbsent,
                'permission' => $totalPermission,
                'late' => $totalLate,
                'rate' => $overallRate,
            ],
            'course_breakdown' => $courseBreakdown,
        ]);
    }

    /**
     * GET /admin/reports/academic
     */
    public function academic(Request $request)
    {
        $perPage = max(1, min(500, (int) $request->input('per_page', 200)));
        $hasExamScore = Schema::hasColumn('grades', 'exam_score');

        $query = Grade::query()
            ->leftJoin('courses', 'grades.course_id', '=', 'courses.id')
            ->leftJoin('departments', 'courses.department_id', '=', 'departments.id')
            ->leftJoin('users', 'grades.student_id', '=', 'users.id');

        if ($request->filled('department_id')) {
            $query->where('courses.department_id', $request->department_id);
        }

        if ($request->filled('course_id')) {
            $query->where('grades.course_id', $request->course_id);
        }

        if ($request->filled('search')) {
            $search = trim($request->search);
            $matchedStudentIds = Student::where('student_code', 'like', "%{$search}%")
                ->orWhere('first_name', 'like', "%{$search}%")
                ->orWhere('last_name', 'like', "%{$search}%")
                ->orWhere(DB::raw("CONCAT(COALESCE(last_name, ''), ' ', COALESCE(first_name, ''))"), 'like', "%{$search}%")
                ->orWhere(DB::raw("CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))"), 'like', "%{$search}%")
                ->get(['id', 'user_id'])
                ->flatMap(fn ($s) => array_filter([$s->id, $s->user_id]))
                ->unique()
                ->values()
                ->all();

            $query->where(function ($q) use ($search, $matchedStudentIds) {
                $q->where('users.first_name', 'like', "%{$search}%")
                    ->orWhere('users.last_name', 'like', "%{$search}%")
                    ->orWhere(DB::raw("CONCAT(COALESCE(users.last_name, ''), ' ', COALESCE(users.first_name, ''))"), 'like', "%{$search}%")
                    ->orWhere(DB::raw("CONCAT(COALESCE(users.first_name, ''), ' ', COALESCE(users.last_name, ''))"), 'like', "%{$search}%")
                    ->orWhere('courses.course_name', 'like', "%{$search}%")
                    ->orWhere('courses.course_code', 'like', "%{$search}%");

                if (!empty($matchedStudentIds)) {
                    $q->orWhereIn('grades.student_id', $matchedStudentIds);
                }
            });
        }

        $summaryRow = (clone $query)->selectRaw("
            COUNT(grades.id) as total_graded,
            AVG(grades.assignment_score) as avg_assignment,
            AVG(grades.quiz_score) as avg_quiz,
            AVG(grades.final_score) as avg_final
        ")->first();

        $selectCols = [
            'grades.id',
            'grades.student_id',
            'grades.course_id',
            'grades.assignment_score',
            'grades.quiz_score',
            'grades.midterm_score',
            'grades.final_score',
            'grades.grade_letter',
            'courses.course_name',
            'courses.course_code',
            'departments.department_name',
            'users.first_name as user_first_name',
            'users.last_name as user_last_name',
            'users.gender as user_gender',
        ];

        if ($hasExamScore) {
            $selectCols[] = 'grades.exam_score';
        }

        $paginated = $query
            ->select($selectCols)
            ->orderByDesc('grades.id')
            ->paginate($perPage);

        $pageStudentIds = collect($paginated->items())->pluck('student_id')->filter()->unique()->values()->all();
        $studentProfiles = !empty($pageStudentIds)
            ? Student::select('id', 'user_id', 'student_code', 'first_name', 'last_name', 'gender')
                ->whereIn('user_id', $pageStudentIds)
                ->orWhereIn('id', $pageStudentIds)
                ->get()
            : collect();
        $stuByUserId = $studentProfiles->whereNotNull('user_id')->keyBy('user_id');
        $stuById = $studentProfiles->keyBy('id');

        $rows = collect($paginated->items())->map(function ($row) use ($hasExamScore, $stuByUserId, $stuById) {
            $prof = $stuByUserId->get($row->student_id) ?? $stuById->get($row->student_id);
            $lastName = $prof?->last_name ?: ($row->user_last_name ?? '');
            $firstName = $prof?->first_name ?: ($row->user_first_name ?? '');
            $fullName = trim($lastName . ' ' . $firstName);

            return [
                'id' => $row->id,
                'student_code' => $prof?->student_code ?: ('STU' . str_pad((string) $row->student_id, 3, '0', STR_PAD_LEFT)),
                'student_name' => $fullName !== '' ? $fullName : '—',
                'gender' => $prof?->gender ?: ($row->user_gender ?? ''),
                'course_code' => $row->course_code ?: '',
                'course_name' => $row->course_name ?: '—',
                'department_name' => $row->department_name ?: '—',
                'assignment_score' => $row->assignment_score,
                'quiz_score' => $row->quiz_score,
                'midterm_score' => $row->midterm_score,
                'exam_score' => $hasExamScore ? ($row->exam_score ?? null) : null,
                'final_score' => $row->final_score,
                'grade_letter' => $row->grade_letter,
            ];
        })->values()->all();

        return response()->json([
            'summary' => [
                'total_graded' => (int) ($summaryRow->total_graded ?? 0),
                'avg_assignment' => round((float) ($summaryRow->avg_assignment ?? 0), 2),
                'avg_quiz' => round((float) ($summaryRow->avg_quiz ?? 0), 2),
                'avg_final' => round((float) ($summaryRow->avg_final ?? 0), 2),
            ],
            'data' => $rows,
            'meta' => [
                'current_page' => $paginated->currentPage(),
                'last_page' => $paginated->lastPage(),
                'per_page' => $paginated->perPage(),
                'total' => $paginated->total(),
            ],
        ]);
    }
}