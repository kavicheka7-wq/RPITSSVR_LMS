// src/components/teacher/TeacherManageAssignments.jsx
import React, {
    useState,
    useEffect,
    useMemo,
    useCallback,
    useRef,
} from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext";
import { useLanguage } from "../../context/LanguageContext";
import {
    ClipboardDocumentListIcon,
    PlusIcon,
    MagnifyingGlassIcon,
    PencilSquareIcon,
    TrashIcon,
    XMarkIcon,
    ArrowPathIcon,
    ExclamationTriangleIcon,
    CalendarIcon,
    EyeIcon,
    ArrowDownTrayIcon,
    ArrowUpTrayIcon,
    PaperClipIcon,
    CheckCircleIcon,
    UserCircleIcon,
    DocumentCheckIcon,
    BookOpenIcon,
    ChevronDownIcon,
    DocumentIcon,
    AcademicCapIcon,
    CheckBadgeIcon,
    Squares2X2Icon,
    CalendarDaysIcon,
} from "@heroicons/react/24/outline";

// ============================================================================
// 📌 ផ្នែកទី១៖ ប្រព័ន្ធផ្ទុកទិន្នន័យតាមគណនីគ្រូម្នាក់ៗ (User-Scoped 0ms Cache)
// ============================================================================
const CACHE_KEY_SHARED_ASSIGNMENTS = "cached_teacher_assignments_list_v6";
const CACHE_KEY_SHARED_COURSES = "cached_teacher_courses_list_v6";
const CACHE_KEY_SHARED_STUDENTS = "cached_teacher_students_list_v6";
const CACHE_KEY_SHARED_MAP = "cached_teacher_course_map_v6";

const getAssignmentsCacheKey = (uid) =>
    `cached_teacher_assignments_list_v8_${uid}`;
const getCoursesCacheKey = (uid) => `cached_teacher_courses_list_v8_${uid}`;
const getStudentsCacheKey = (uid) => `cached_teacher_students_list_v8_${uid}`;
const getCourseMapCacheKey = (uid) => `cached_teacher_course_map_v8_${uid}`;
const getSelectedYearKey = (uid) =>
    `cached_teacher_assignments_selected_year_${uid}`;
const getSelectedCourseKey = (uid) =>
    `cached_teacher_assignments_selected_course_${uid}`;
const getSelectedShiftKey = (uid) =>
    `cached_teacher_assignments_selected_shift_${uid}`;
const getSubmissionsCacheKey = (uid, assignmentId) =>
    `cached_teacher_assignment_subs_v4_${uid}_${assignmentId}`;

const ASSIGNMENTS_MEM_CACHE = {
    uid: null,
    assignments: null,
    courses: null,
    allStudents: null,
    courseMap: null,
    submissionsByAssignment: {},
    lastSyncedAt: 0,
};

const runWhenIdle = (fn, fallbackDelay = 300) => {
    if (
        typeof window !== "undefined" &&
        typeof window.requestIdleCallback === "function"
    ) {
        window.requestIdleCallback(fn, { timeout: 1500 });
    } else {
        setTimeout(fn, fallbackDelay);
    }
};

const readStorageJson = (key, fallback) => {
    try {
        const raw = sessionStorage.getItem(key) || localStorage.getItem(key);
        return raw !== null ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
};

const isTempId = (id) => String(id ?? "").startsWith("temp_");

// ✅ លុបជួរ temp_, file_data (Base64 ធំៗ) និង blob: URL ចេញមុន Save ចូល Storage
const stripHeavyAssignmentsForCache = (list) => {
    if (!Array.isArray(list)) return [];
    return list
        .filter((asg) => asg && !isTempId(asg.id))
        .map((asg) => {
            if (typeof asg !== "object") return asg;
            const { file_data, ...copy } = asg;
            if (
                typeof copy.file_path === "string" &&
                copy.file_path.startsWith("blob:")
            ) {
                copy.file_path = null;
            }
            return copy;
        });
};

const safeSaveAssignmentsCache = (uid, list) => {
    runWhenIdle(() => {
        const slim = stripHeavyAssignmentsForCache(list);
        try {
            const str = JSON.stringify(slim);
            try {
                sessionStorage.setItem(getAssignmentsCacheKey(uid), str);
            } catch {}
            localStorage.setItem(getAssignmentsCacheKey(uid), str);
            localStorage.setItem(CACHE_KEY_SHARED_ASSIGNMENTS, str);
        } catch {}
    });
};

const stripHeavyStudentsForCache = (list) => {
    if (!Array.isArray(list)) return [];
    return list.map((stu) => {
        if (!stu || typeof stu !== "object") return stu;
        const copy = { ...stu };
        if (
            typeof copy.profile_image === "string" &&
            copy.profile_image.startsWith("data:") &&
            copy.profile_image.length > 12000
        ) {
            copy.profile_image = null;
        }
        if (copy.user && typeof copy.user === "object") {
            copy.user = {
                id: copy.user.id,
                status: copy.user.status,
                email: copy.user.email,
            };
        }
        return copy;
    });
};

const stripHeavySubmissionsForCache = (subsList) => {
    if (!Array.isArray(subsList)) return [];
    return subsList.map((sub) => {
        if (!sub || typeof sub !== "object") return sub;
        const { file_data, ...copy } = sub;
        if (
            typeof copy.file_path === "string" &&
            copy.file_path.startsWith("data:") &&
            copy.file_path.length > 15000
        ) {
            copy.file_path = null;
        }
        if (
            typeof copy.file_url === "string" &&
            copy.file_url.startsWith("data:") &&
            copy.file_url.length > 15000
        ) {
            copy.file_url = null;
        }
        if (copy.student && typeof copy.student === "object") {
            const stuCopy = { ...copy.student };
            if (
                typeof stuCopy.profile_image === "string" &&
                stuCopy.profile_image.startsWith("data:") &&
                stuCopy.profile_image.length > 12000
            ) {
                stuCopy.profile_image = null;
            }
            copy.student = stuCopy;
        }
        return copy;
    });
};

const resolveTeacherUid = (contextUser, contextTeacher) => {
    const target = contextUser || contextTeacher;
    if (target) {
        const id =
            target.id || target.user_id || target.teacher?.id || target.email;
        if (id) return String(id);
    }
    try {
        const raw =
            sessionStorage.getItem("user") ||
            sessionStorage.getItem("auth_user") ||
            localStorage.getItem("user") ||
            localStorage.getItem("auth_user") ||
            sessionStorage.getItem("teacher") ||
            localStorage.getItem("teacher");
        if (raw) {
            const parsed = JSON.parse(raw);
            const u = parsed?.user || parsed?.data || parsed;
            const id = u?.id || u?.user_id || u?.teacher?.id || u?.email;
            if (id) return String(id);
        }
    } catch {}
    return "default_teacher";
};

const normalizeShiftKey = (shiftVal) => {
    const s = (shiftVal || "").toString().trim().toLowerCase();
    if (
        s === "saturday-sunday" ||
        s.includes("សៅរ៍") ||
        s.includes("សៅរី៍") ||
        s.includes("អាទិត្យ") ||
        s.includes("sat") ||
        s.includes("weekend")
    ) {
        return "Saturday-Sunday";
    }
    if (
        s === "monday-friday" ||
        s.includes("ចន្ទ") ||
        s.includes("សុក្រ") ||
        s.includes("mon") ||
        s.includes("weekday")
    ) {
        return "Monday-Friday";
    }
    return s ? shiftVal : "Monday-Friday";
};

// ✅ គាំទ្រទាំងម៉ោង UTC 'Z' ពី Laravel និងម៉ោង Local ធម្មតា
const extractExactDateTimeParts = (rawVal) => {
    if (!rawVal) return null;

    if (rawVal instanceof Date && !isNaN(rawVal.getTime())) {
        return {
            year: rawVal.getFullYear(),
            month: rawVal.getMonth() + 1,
            day: rawVal.getDate(),
            hour: rawVal.getHours(),
            minute: rawVal.getMinutes(),
        };
    }

    const str = String(rawVal).trim();

    // ✅ ១. បើមានសញ្ញា Timezone នៅខាងចុង (Z ឬ +07:00) ឱ្យ new Date() បម្លែងមកម៉ោងកម្ពុជា (+07:00) ជាមុន
    if (/([zZ]|[+-]\d{2}:?\d{2})$/.test(str)) {
        const d = new Date(str);
        if (!isNaN(d.getTime())) {
            return {
                year: d.getFullYear(),
                month: d.getMonth() + 1,
                day: d.getDate(),
                hour: d.getHours(),
                minute: d.getMinutes(),
            };
        }
    }

    // ✅ ២. បើគ្មានសញ្ញា Timezone ទេ ទើបកាត់យកតម្លៃផ្ទាល់
    const match = str.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/);
    if (match) {
        return {
            year: parseInt(match[1], 10),
            month: parseInt(match[2], 10),
            day: parseInt(match[3], 10),
            hour: parseInt(match[4], 10),
            minute: parseInt(match[5], 10),
        };
    }

    const d = new Date(str);
    if (!isNaN(d.getTime())) {
        return {
            year: d.getFullYear(),
            month: d.getMonth() + 1,
            day: d.getDate(),
            hour: d.getHours(),
            minute: d.getMinutes(),
        };
    }

    return null;
};

const toDatetimeLocalInput = (dateVal) => {
    const parts = extractExactDateTimeParts(dateVal);
    if (!parts) return "";
    const y = String(parts.year).padStart(4, "0");
    const m = String(parts.month).padStart(2, "0");
    const d = String(parts.day).padStart(2, "0");
    const hr = String(parts.hour).padStart(2, "0");
    const min = String(parts.minute).padStart(2, "0");
    return `${y}-${m}-${d}T${hr}:${min}`;
};

const toBackendDateTime = (inputVal) => {
    const parts = extractExactDateTimeParts(inputVal);
    if (!parts) return null;
    const y = String(parts.year).padStart(4, "0");
    const m = String(parts.month).padStart(2, "0");
    const d = String(parts.day).padStart(2, "0");
    const hr = String(parts.hour).padStart(2, "0");
    const min = String(parts.minute).padStart(2, "0");
    return `${y}-${m}-${d} ${hr}:${min}:00`;
};

const toComparableTimeMs = (val) => {
    const p = extractExactDateTimeParts(val);
    if (!p) return NaN;
    return new Date(
        p.year,
        p.month - 1,
        p.day,
        p.hour,
        p.minute,
        0,
        0,
    ).getTime();
};

const detectStudentYearNum = (student) => {
    if (!student) return null;

    const normalizeText = (val) =>
        (val ?? "")
            .toString()
            .replace(/[\u200B-\u200D\uFEFF]/g, "")
            .replace(/[០-៩]/g, (ch) => String("០១២៣៤៥៦៧៨៩".indexOf(ch)))
            .toLowerCase()
            .trim();

    const rawBatch = normalizeText(
        student.batch_year ??
            student.year ??
            student.academic_year ??
            student.study_year ??
            student.year_level ??
            student.student?.batch_year ??
            student.student?.year ??
            student.student?.academic_year ??
            student.student_profile?.batch_year ??
            student.student_profile?.year ??
            "",
    );

    let m =
        rawBatch.match(/ឆ្នាំ\s*(?:ទី)?\s*([1-4])/) ||
        rawBatch.match(/(?:year|yr)[\s\-_]*([1-4])/) ||
        rawBatch.match(/(?:^|[\s\-_(])y([1-4])(?:$|[\s\-_)])/) ||
        rawBatch.match(/\b([1-4])(?:st|nd|rd|th)\b/) ||
        rawBatch.match(/^([1-4])$/);
    if (m) return m[1];

    const rawCode = normalizeText(
        student.student_code ??
            student.student?.student_code ??
            student.student_profile?.student_code ??
            "",
    );
    m = rawCode.match(/(?:^|[\s\-_(])y([1-4])(?:$|[\s\-_)])/);
    if (m) return m[1];

    return null;
};

const extractStudentCourseIds = (student) => {
    if (!student) return [];
    const ids = new Set();
    if (student.course_id) ids.add(String(student.course_id));
    if (student.pivot?.course_id) ids.add(String(student.pivot.course_id));
    if (Array.isArray(student.enrolled_course_ids)) {
        student.enrolled_course_ids.forEach(
            (id) => id != null && ids.add(String(id)),
        );
    }
    if (Array.isArray(student.course_ids)) {
        student.course_ids.forEach((id) => id != null && ids.add(String(id)));
    }
    if (Array.isArray(student.courses)) {
        student.courses.forEach((c) => {
            const cid = c?.id ?? c?.course_id ?? c?.pivot?.course_id ?? c;
            if (cid != null && typeof cid !== "object") ids.add(String(cid));
        });
    }
    if (Array.isArray(student.enrolled_courses)) {
        student.enrolled_courses.forEach((c) => {
            const cid = c?.id ?? c?.course_id ?? c?.pivot?.course_id ?? c;
            if (cid != null && typeof cid !== "object") ids.add(String(cid));
        });
    }
    if (Array.isArray(student.enrollments)) {
        student.enrollments.forEach((e) => {
            const cid = e?.course_id ?? e?.course?.id ?? e;
            if (cid != null && typeof cid !== "object") ids.add(String(cid));
        });
    }
    return Array.from(ids);
};

const isStudentEnrolledInCourse = (student, courseId, courseMap) => {
    if (!student || !courseId) return false;
    const cid = String(courseId);

    const directCourseIds = extractStudentCourseIds(student);
    if (directCourseIds.includes(cid)) return true;

    const mappedIds = courseMap?.[cid];
    if (Array.isArray(mappedIds) && mappedIds.length > 0) {
        const candidateStudentIds = [
            student.id,
            student.user_id,
            student.student_id,
            student.student?.id,
            student.student?.user_id,
            student.student_profile?.id,
            student.student_profile?.user_id,
            student.user?.id,
        ]
            .filter((v) => v !== undefined && v !== null && v !== "")
            .map((v) => String(v));

        const mappedStrSet = new Set(
            mappedIds.map((item) =>
                typeof item === "object" && item !== null
                    ? String(item.student_id ?? item.user_id ?? item.id ?? "")
                    : String(item),
            ),
        );

        return candidateStudentIds.some((sid) => mappedStrSet.has(sid));
    }

    return false;
};

const pushLocalNotification = (notif) => {
    try {
        const userObjStr =
            sessionStorage.getItem("auth_user") ||
            sessionStorage.getItem("user") ||
            localStorage.getItem("auth_user") ||
            localStorage.getItem("user");
        let uid = "default";
        let role = "teacher";
        if (userObjStr) {
            const userObj = JSON.parse(userObjStr);
            const u = userObj?.user || userObj?.data || userObj;
            uid = u?.id || u?.user_id || u?.email || "default";
            if (u?.role) {
                const rName =
                    typeof u.role === "string"
                        ? u.role
                        : u.role.role_name || u.role.name || "teacher";
                role = rName.toString().toLowerCase();
            } else if (Number(u?.role_id) === 1) {
                role = "admin";
            } else if (Number(u?.role_id) === 3) {
                role = "student";
            }
        }

        const keysToUpdate = Array.from(
            new Set([`lms_notifs_teacher_${uid}`, `lms_notifs_${role}_${uid}`]),
        );

        const newNotif = {
            id: `local_assign_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            time: new Date().toISOString(),
            read: false,
            ...notif,
        };

        keysToUpdate.forEach((key) => {
            const saved = localStorage.getItem(key);
            const existing = saved ? JSON.parse(saved) : [];
            const updated = [newNotif, ...existing].slice(0, 40);
            localStorage.setItem(key, JSON.stringify(updated));
        });

        window.dispatchEvent(new Event("lms_notifications_sync_event"));
    } catch (e) {
        console.error("Local notification error:", e);
    }
};

export default function TeacherManageAssignments() {
    const { t, language } = useLanguage();
    const { user, teacher } = useAuth();
    const location = useLocation();
    const [searchParams] = useSearchParams();
    const [failedAvatars, setFailedAvatars] = useState({});
    const abortControllerRef = useRef(null);
    const isBusyRef = useRef(false);
    const pendingBgSyncRef = useRef(0);

    const initialRouteCourseId =
        searchParams.get("course_id") || location.state?.courseId || "";

    const currentTeacherId = useMemo(
        () => resolveTeacherUid(user, teacher),
        [user, teacher],
    );

    if (
        ASSIGNMENTS_MEM_CACHE.uid &&
        ASSIGNMENTS_MEM_CACHE.uid !== currentTeacherId
    ) {
        ASSIGNMENTS_MEM_CACHE.assignments = null;
        ASSIGNMENTS_MEM_CACHE.courses = null;
        ASSIGNMENTS_MEM_CACHE.allStudents = null;
        ASSIGNMENTS_MEM_CACHE.courseMap = null;
        ASSIGNMENTS_MEM_CACHE.submissionsByAssignment = {};
        ASSIGNMENTS_MEM_CACHE.lastSyncedAt = 0;
    }
    ASSIGNMENTS_MEM_CACHE.uid = currentTeacherId;

    const [assignments, setAssignments] = useState(() => {
        if (Array.isArray(ASSIGNMENTS_MEM_CACHE.assignments)) {
            return ASSIGNMENTS_MEM_CACHE.assignments;
        }
        const fromUserKey = readStorageJson(
            getAssignmentsCacheKey(currentTeacherId),
            null,
        );
        if (Array.isArray(fromUserKey)) {
            ASSIGNMENTS_MEM_CACHE.assignments = fromUserKey;
            return fromUserKey;
        }
        return readStorageJson(CACHE_KEY_SHARED_ASSIGNMENTS, []);
    });

    const [courses, setCourses] = useState(() => {
        if (Array.isArray(ASSIGNMENTS_MEM_CACHE.courses))
            return ASSIGNMENTS_MEM_CACHE.courses;
        const cached =
            readStorageJson(getCoursesCacheKey(currentTeacherId), null) ||
            readStorageJson(CACHE_KEY_SHARED_COURSES, []);
        ASSIGNMENTS_MEM_CACHE.courses = cached;
        return cached;
    });

    const [allStudents, setAllStudents] = useState(() => {
        if (Array.isArray(ASSIGNMENTS_MEM_CACHE.allStudents))
            return ASSIGNMENTS_MEM_CACHE.allStudents;
        const cached =
            readStorageJson(getStudentsCacheKey(currentTeacherId), null) ||
            readStorageJson(CACHE_KEY_SHARED_STUDENTS, []);
        ASSIGNMENTS_MEM_CACHE.allStudents = cached;
        return cached;
    });

    const [courseMap, setCourseMap] = useState(() => {
        if (ASSIGNMENTS_MEM_CACHE.courseMap)
            return ASSIGNMENTS_MEM_CACHE.courseMap;
        const cached =
            readStorageJson(getCourseMapCacheKey(currentTeacherId), null) ||
            readStorageJson(CACHE_KEY_SHARED_MAP, {});
        ASSIGNMENTS_MEM_CACHE.courseMap = cached;
        return cached;
    });

    const [searchTerm, setSearchTerm] = useState("");

    const [selectedYear, setSelectedYear] = useState(() => {
        if (initialRouteCourseId) {
            const enrolledInRouteCourse = (
                ASSIGNMENTS_MEM_CACHE.allStudents || []
            ).find((s) =>
                isStudentEnrolledInCourse(
                    s,
                    initialRouteCourseId,
                    ASSIGNMENTS_MEM_CACHE.courseMap,
                ),
            );
            const detectedY = detectStudentYearNum(enrolledInRouteCourse);
            if (detectedY) return detectedY;
        }
        try {
            return (
                sessionStorage.getItem(getSelectedYearKey(currentTeacherId)) ||
                "all"
            );
        } catch {
            return "all";
        }
    });

    const [selectedCourse, setSelectedCourse] = useState(() => {
        if (initialRouteCourseId) return String(initialRouteCourseId);
        try {
            const savedYear =
                sessionStorage.getItem(getSelectedYearKey(currentTeacherId)) ||
                "all";
            if (savedYear === "all") return "";
            return (
                sessionStorage.getItem(
                    getSelectedCourseKey(currentTeacherId),
                ) || ""
            );
        } catch {
            return "";
        }
    });

    const [selectedShift, setSelectedShift] = useState(() => {
        try {
            return (
                sessionStorage.getItem(getSelectedShiftKey(currentTeacherId)) ||
                "all"
            );
        } catch {
            return "all";
        }
    });

    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [selectedAssignment, setSelectedAssignment] = useState(null);
    const [showAddModal, setShowAddModal] = useState(false);
    const [editingAssignment, setEditingAssignment] = useState(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [formError, setFormError] = useState("");
    const [deleteError, setDeleteError] = useState("");

    // ✅ ស្ថានភាពសម្រាប់ឯកសារភ្ជាប់កិច្ចការ (PDF / Word / Excel / PPT / Image / ZIP)
    const [assignmentFile, setAssignmentFile] = useState(null);
    const [existingFileName, setExistingFileName] = useState("");
    const [removeExistingFile, setRemoveExistingFile] = useState(false);

    // Submissions Modal State
    const [showSubmissionsModal, setShowSubmissionsModal] = useState(false);
    const [viewingAssignment, setViewingAssignment] = useState(null);
    const [submissions, setSubmissions] = useState([]);
    const [submissionSearch, setSubmissionSearch] = useState("");
    const [statusFilter, setStatusFilter] = useState("all");
    const [submissionShiftFilter, setSubmissionShiftFilter] = useState("all");
    const [gradingData, setGradingData] = useState({});
    const [previewModal, setPreviewModal] = useState({
        open: false,
        loading: false,
        title: "",
        blobUrl: null,
        isObjectUrl: false,
        mimeType: "",
        error: "",
    });

    const [formData, setFormData] = useState({
        course_id: "",
        title: "",
        description: "",
        due_date: "",
        total_score: 20,
    });

    useEffect(() => {
    isBusyRef.current = Boolean(
      showAddModal ||
        showDeleteModal ||
        showSubmissionsModal ||
        previewModal.open ||
        isSubmitting
    );
  }, [showAddModal, showDeleteModal, showSubmissionsModal, previewModal.open, isSubmitting]);

    useEffect(() => {
        if (initialRouteCourseId && allStudents.length > 0) {
            const cid = String(initialRouteCourseId);
            setSelectedCourse(cid);
            const enrolledStudent = allStudents.find((s) =>
                isStudentEnrolledInCourse(s, cid, courseMap),
            );
            const detectedY = detectStudentYearNum(enrolledStudent);
            if (detectedY) setSelectedYear(detectedY);
        }
    }, [initialRouteCourseId, allStudents, courseMap]);

    const handleSelectYearCard = (yearKey) => {
        setSelectedYear(yearKey);
        setSelectedCourse("");
        try {
            sessionStorage.setItem(
                getSelectedYearKey(currentTeacherId),
                yearKey,
            );
            sessionStorage.removeItem(getSelectedCourseKey(currentTeacherId));
        } catch {}
    };

    const handleCourseChange = (e) => {
        const newCourseId = e.target.value;
        setSelectedCourse(newCourseId);
        try {
            sessionStorage.setItem(
                getSelectedCourseKey(currentTeacherId),
                newCourseId,
            );
        } catch {}
    };

    const handleSelectShiftTab = (shiftKey) => {
        setSelectedShift(shiftKey);
        try {
            sessionStorage.setItem(
                getSelectedShiftKey(currentTeacherId),
                shiftKey,
            );
        } catch {}
    };

    // ============================================================================
    // 📌 ផ្នែកទី២៖ ទាញយកទិន្នន័យដោយឯករាជ្យ + Auto-Sync (10s) & Tab Focus (2s)
    // ============================================================================
    const buildStudentsSig = useCallback((list) => {
        return (Array.isArray(list) ? list : [])
            .map((s) =>
                [
                    s.id,
                    s.user_id,
                    s.student_code,
                    s.first_name,
                    s.last_name,
                    s.email,
                    s.batch_year,
                    s.study_shift,
                    extractStudentCourseIds(s).join(","),
                    typeof s.profile_image === "string"
                        ? `${s.profile_image.length}:${s.profile_image.slice(0, 40)}`
                        : "",
                ].join(":"),
            )
            .join("|");
    }, []);

    const fetchAllAssignmentsData = useCallback(
        async (forceRefresh = false) => {
            if (isBusyRef.current || pendingBgSyncRef.current > 0) return;

            if (!forceRefresh) {
                const cachedAsg = readStorageJson(
                    getAssignmentsCacheKey(currentTeacherId),
                    null,
                );
                const cachedCrs = readStorageJson(
                    getCoursesCacheKey(currentTeacherId),
                    null,
                );
                const cachedStd = readStorageJson(
                    getStudentsCacheKey(currentTeacherId),
                    null,
                );
                const cachedMap = readStorageJson(
                    getCourseMapCacheKey(currentTeacherId),
                    null,
                );

                if (Array.isArray(cachedAsg) && cachedAsg.length > 0) {
                    setAssignments(cachedAsg);
                    ASSIGNMENTS_MEM_CACHE.assignments = cachedAsg;
                }
                if (Array.isArray(cachedCrs) && cachedCrs.length > 0) {
                    setCourses(cachedCrs);
                    ASSIGNMENTS_MEM_CACHE.courses = cachedCrs;
                }
                if (Array.isArray(cachedStd) && cachedStd.length > 0) {
                    setAllStudents(cachedStd);
                    ASSIGNMENTS_MEM_CACHE.allStudents = cachedStd;
                }
                if (cachedMap && Object.keys(cachedMap).length > 0) {
                    setCourseMap(cachedMap);
                    ASSIGNMENTS_MEM_CACHE.courseMap = cachedMap;
                }
            }

            const now = Date.now();
            if (
                !forceRefresh &&
                ASSIGNMENTS_MEM_CACHE.uid === currentTeacherId &&
                Array.isArray(ASSIGNMENTS_MEM_CACHE.assignments) &&
                ASSIGNMENTS_MEM_CACHE.assignments.length > 0 &&
                Array.isArray(ASSIGNMENTS_MEM_CACHE.courses) &&
                ASSIGNMENTS_MEM_CACHE.courses.length > 0 &&
                now - ASSIGNMENTS_MEM_CACHE.lastSyncedAt < 10000
            ) {
                return;
            }

            if (abortControllerRef.current) {
                abortControllerRef.current.abort();
            }
            const controller = new AbortController();
            abortControllerRef.current = controller;

            // ១. ទាញបញ្ជីកិច្ចការ និងឆែកទិន្នន័យថ្មីមុន Update
            api.get("/teacher/assignments", { signal: controller.signal })
                .then((asgRes) => {
                    if (
                        controller.signal.aborted ||
                        isBusyRef.current ||
                        pendingBgSyncRef.current > 0 ||
                        asgRes.data?.error_debug
                    ) {
                        return;
                    }
                    const rawAsg = asgRes.data?.data ?? asgRes.data ?? [];
                    const validAssignments = Array.isArray(rawAsg)
                        ? rawAsg
                        : [];
                    const hasChanged =
                        JSON.stringify(ASSIGNMENTS_MEM_CACHE.assignments) !==
                        JSON.stringify(validAssignments);

                    ASSIGNMENTS_MEM_CACHE.uid = currentTeacherId;
                    ASSIGNMENTS_MEM_CACHE.lastSyncedAt = Date.now();

                    if (hasChanged) {
                        setAssignments(validAssignments);
                        ASSIGNMENTS_MEM_CACHE.assignments = validAssignments;
                        safeSaveAssignmentsCache(
                            currentTeacherId,
                            validAssignments,
                        );
                    }
                })
                .catch((error) => {
                    if (
                        error.name === "CanceledError" ||
                        error.code === "ERR_CANCELED"
                    )
                        return;
                    console.error("Error syncing assignments data:", error);
                });

            // ២. ទាញមុខវិជ្ជា និងឆែកទិន្នន័យថ្មីមុន Update
            api.get("/teacher/courses", { signal: controller.signal })
                .then((crsRes) => {
                    if (
                        controller.signal.aborted ||
                        isBusyRef.current ||
                        crsRes.data?.error_debug
                    ) {
                        return;
                    }
                    const rawCrs = crsRes.data?.data ?? crsRes.data ?? [];
                    const validCourses = Array.isArray(rawCrs) ? rawCrs : [];
                    const hasChanged =
                        JSON.stringify(ASSIGNMENTS_MEM_CACHE.courses) !==
                        JSON.stringify(validCourses);

                    if (hasChanged) {
                        setCourses(validCourses);
                        ASSIGNMENTS_MEM_CACHE.courses = validCourses;
                        runWhenIdle(() => {
                            try {
                                const str = JSON.stringify(validCourses);
                                sessionStorage.setItem(
                                    getCoursesCacheKey(currentTeacherId),
                                    str,
                                );
                                localStorage.setItem(
                                    getCoursesCacheKey(currentTeacherId),
                                    str,
                                );
                                localStorage.setItem(
                                    CACHE_KEY_SHARED_COURSES,
                                    str,
                                );
                            } catch {}
                        });
                    }
                })
                .catch(() => {});

            // ៣. ទាញបញ្ជីសិស្ស និង courseMap (សម្រាប់កំណត់ឆ្នាំ និងវេនសិក្សាឱ្យទាន់សម័យ)
            api.get("/teacher/students", { signal: controller.signal })
                .then((stdRes) => {
                    if (
                        controller.signal.aborted ||
                        isBusyRef.current ||
                        stdRes.data?.error_debug
                    ) {
                        return;
                    }
                    const rawStd = stdRes.data?.data ?? stdRes.data ?? [];
                    const validStudents = Array.isArray(rawStd) ? rawStd : [];
                    const studentsChanged =
                        buildStudentsSig(ASSIGNMENTS_MEM_CACHE.allStudents) !==
                        buildStudentsSig(validStudents);

                    if (studentsChanged) {
                        setAllStudents(validStudents);
                        ASSIGNMENTS_MEM_CACHE.allStudents = validStudents;
                        runWhenIdle(() => {
                            try {
                                const slimStr = JSON.stringify(
                                    stripHeavyStudentsForCache(validStudents),
                                );
                                sessionStorage.setItem(
                                    getStudentsCacheKey(currentTeacherId),
                                    slimStr,
                                );
                                localStorage.setItem(
                                    getStudentsCacheKey(currentTeacherId),
                                    slimStr,
                                );
                                localStorage.setItem(
                                    CACHE_KEY_SHARED_STUDENTS,
                                    slimStr,
                                );
                            } catch {}
                        });
                    }

                    if (stdRes.data?.course_students_map) {
                        const newMapStr = JSON.stringify(
                            stdRes.data.course_students_map,
                        );
                        if (
                            JSON.stringify(ASSIGNMENTS_MEM_CACHE.courseMap) !==
                            newMapStr
                        ) {
                            setCourseMap(stdRes.data.course_students_map);
                            ASSIGNMENTS_MEM_CACHE.courseMap =
                                stdRes.data.course_students_map;
                            runWhenIdle(() => {
                                try {
                                    sessionStorage.setItem(
                                        getCourseMapCacheKey(currentTeacherId),
                                        newMapStr,
                                    );
                                    localStorage.setItem(
                                        getCourseMapCacheKey(currentTeacherId),
                                        newMapStr,
                                    );
                                    localStorage.setItem(
                                        CACHE_KEY_SHARED_MAP,
                                        newMapStr,
                                    );
                                } catch {}
                            });
                        }
                    }
                })
                .catch(() => {});
        },
        [currentTeacherId, buildStudentsSig],
    );

    useEffect(() => {
        fetchAllAssignmentsData(false);

        const handleVisibilityOrFocus = () => {
            if (
                document.visibilityState === "visible" &&
                !isBusyRef.current &&
                pendingBgSyncRef.current === 0 &&
                Date.now() - ASSIGNMENTS_MEM_CACHE.lastSyncedAt > 5000
            ) {
                fetchAllAssignmentsData(true);
            }
        };

        const syncInterval = setInterval(() => {
            if (
                document.visibilityState === "visible" &&
                !isBusyRef.current &&
                pendingBgSyncRef.current === 0
            ) {
                fetchAllAssignmentsData(true);
            }
        }, 60000);

        window.addEventListener("focus", handleVisibilityOrFocus);
        document.addEventListener("visibilitychange", handleVisibilityOrFocus);

        return () => {
            clearInterval(syncInterval);
            window.removeEventListener("focus", handleVisibilityOrFocus);
            document.removeEventListener(
                "visibilitychange",
                handleVisibilityOrFocus,
            );
            if (abortControllerRef.current) {
                abortControllerRef.current.abort();
            }
        };
    }, [fetchAllAssignmentsData]);

    const fetchAssignments = useCallback(async () => {
        try {
            const response = await api.get("/teacher/assignments");
            if (response.data?.error_debug) return;
            const assignmentsData = response.data?.data ?? response.data ?? [];
            const validAssignments = Array.isArray(assignmentsData)
                ? assignmentsData
                : [];
            const hasChanged =
                JSON.stringify(ASSIGNMENTS_MEM_CACHE.assignments) !==
                JSON.stringify(validAssignments);

            ASSIGNMENTS_MEM_CACHE.uid = currentTeacherId;
            ASSIGNMENTS_MEM_CACHE.lastSyncedAt = Date.now();

            if (hasChanged) {
                setAssignments(validAssignments);
                ASSIGNMENTS_MEM_CACHE.assignments = validAssignments;
                runWhenIdle(() => {
                    try {
                        const str = JSON.stringify(validAssignments);
                        sessionStorage.setItem(
                            getAssignmentsCacheKey(currentTeacherId),
                            str,
                        );
                        localStorage.setItem(
                            getAssignmentsCacheKey(currentTeacherId),
                            str,
                        );
                        localStorage.setItem(CACHE_KEY_SHARED_ASSIGNMENTS, str);
                    } catch {}
                });
            }
        } catch (error) {
            console.error("Error fetching assignments:", error);
        }
    }, [currentTeacherId]);

    // ============================================================================
    // 📌 ផ្នែកទី៣៖ ការគណនាឆ្នាំសិក្សា និងវេនសិក្សា
    // ============================================================================
    const isSpecificShiftSelected =
        selectedShift !== "all" && selectedShift !== "";

    const getStudyShiftLabel = (shift) => {
        const norm = normalizeShiftKey(shift);
        if (language === "km") {
            const shifts = {
                "Monday-Friday": "ចន្ទ-សុក្រ",
                "Saturday-Sunday": "សៅរ៍-អាទិត្យ",
            };
            return shifts[norm] || shift || "—";
        }
        return norm || shift || "—";
    };

    const enrichedCourses = useMemo(() => {
        const courseById = new Map();

        if (Array.isArray(courses)) {
            courses.forEach((c) => {
                if (c && c.id != null) courseById.set(String(c.id), c);
            });
        }

        if (Array.isArray(assignments)) {
            assignments.forEach((asg) => {
                if (asg?.course && asg.course.id != null) {
                    const cid = String(asg.course.id);
                    if (!courseById.has(cid)) courseById.set(cid, asg.course);
                }
            });
        }

        return Array.from(courseById.values()).map((course) => {
            const cid = String(course.id);
            const enrolledList = (allStudents || []).filter((s) =>
                isStudentEnrolledInCourse(s, cid, courseMap),
            );

            const yearFreq = {};
            const shiftsSet = new Set();

            enrolledList.forEach((s) => {
                const y = detectStudentYearNum(s);
                if (y) yearFreq[y] = (yearFreq[y] || 0) + 1;
                const normShift = normalizeShiftKey(s.study_shift);
                if (normShift) shiftsSet.add(normShift);
            });

            // Fallback៖ បើ course មាន students ឬ enrollments ភ្ជាប់មកស្រាប់ពី API
            if (Object.keys(yearFreq).length === 0) {
                if (Array.isArray(course.students)) {
                    course.students.forEach((s) => {
                        const y = detectStudentYearNum(s);
                        if (y) yearFreq[y] = (yearFreq[y] || 0) + 1;
                        const normShift = normalizeShiftKey(s.study_shift);
                        if (normShift) shiftsSet.add(normShift);
                    });
                }
                if (Array.isArray(course.enrollments)) {
                    course.enrollments.forEach((enr) => {
                        const stu = enr?.student || enr?.user || enr;
                        const y = detectStudentYearNum(stu);
                        if (y) yearFreq[y] = (yearFreq[y] || 0) + 1;
                        const normShift = normalizeShiftKey(stu?.study_shift);
                        if (normShift) shiftsSet.add(normShift);
                    });
                }
            }

            const backendYears = Array.isArray(course.enrolled_years)
                ? course.enrolled_years
                      .map((y) => String(y))
                      .filter((y) => ["1", "2", "3", "4"].includes(y))
                : [];

            const enrolledYears =
                Object.keys(yearFreq).length > 0
                    ? Object.keys(yearFreq).sort()
                    : Array.from(new Set(backendYears)).sort();

            // ✅ ទី១៖ ដាក់អាទិភាពលើឆ្នាំសិក្សារបស់សិស្សដែលបានចុះឈ្មោះរៀនពិតប្រាកដមុនគេ
            let primaryYear = null;
            if (Object.keys(yearFreq).length > 0) {
                primaryYear = enrolledYears.reduce((a, b) =>
                    (yearFreq[a] || 0) >= (yearFreq[b] || 0) ? a : b,
                );
            } else if (
                course.primary_year &&
                ["1", "2", "3", "4"].includes(String(course.primary_year))
            ) {
                primaryYear = String(course.primary_year);
            } else if (enrolledYears.length > 0) {
                primaryYear = enrolledYears[0];
            }

            // ✅ ទី២៖ បើមិនទាន់មានសិស្សចុះឈ្មោះទេ ទើបឆែកលេខឆ្នាំពីឈ្មោះ ឬកូដមុខវិជ្ជា (មិនបង្ខំដាក់ឆ្នាំទី១)
            if (!primaryYear) {
                primaryYear = detectStudentYearNum({
                    batch_year: `${course.year || ""} ${course.course_code || ""} ${course.course_name || ""}`,
                });
            }

            if (shiftsSet.size === 0) {
                const fromCourseShift = `${course.study_shift || ""} ${
                    course.course_name || ""
                } ${course.description || ""}`.toLowerCase();
                if (
                    fromCourseShift.includes("សៅរ៍") ||
                    fromCourseShift.includes("អាទិត្យ") ||
                    fromCourseShift.includes("sat") ||
                    fromCourseShift.includes("weekend")
                ) {
                    shiftsSet.add("Saturday-Sunday");
                } else {
                    shiftsSet.add("Monday-Friday");
                }
            }

            return {
                ...course,
                enrolledCount: enrolledList.length,
                enrolledYears,
                primaryYear: primaryYear ? String(primaryYear) : null,
                yearsList:
                    enrolledYears.length > 0
                        ? enrolledYears
                        : primaryYear
                          ? [String(primaryYear)]
                          : [],
                shiftsList: Array.from(shiftsSet),
            };
        });
    }, [courses, assignments, allStudents, courseMap]);

    const doesAssignmentHaveShift = useCallback(
        (assignment, targetShiftKey, matchedCourseObj) => {
            if (!targetShiftKey || targetShiftKey === "all") return true;
            const cid = String(assignment?.course_id || "");
            const enrolledInCourse = (allStudents || []).filter((s) =>
                isStudentEnrolledInCourse(s, cid, courseMap),
            );
            if (enrolledInCourse.length > 0) {
                return enrolledInCourse.some(
                    (s) => normalizeShiftKey(s.study_shift) === targetShiftKey,
                );
            }
            const courseShifts = matchedCourseObj?.shiftsList || [
                "Monday-Friday",
            ];
            return courseShifts.includes(targetShiftKey);
        },
        [allStudents, courseMap],
    );

    // ✅ ទាញយកតែមុខវិជ្ជាដែលត្រូវនឹងឆ្នាំនោះពិតប្រាកដ (មិនបង្ហាញមុខវិជ្ជាឆ្នាំផ្សេងទេ)
    const getCoursesForYearKey = useCallback(
        (yearKey) => {
            if (!yearKey || yearKey === "all") return enrichedCourses;
            const targetYear = String(yearKey);
            return enrichedCourses.filter((course) => {
                if (
                    Array.isArray(course.enrolledYears) &&
                    course.enrolledYears.length > 0
                ) {
                    return course.enrolledYears.includes(targetYear);
                }
                return course.primaryYear === targetYear;
            });
        },
        [enrichedCourses],
    );

    const visibleCoursesForSelectedYear = useMemo(() => {
        if (selectedYear === "all" || !selectedYear) return [];
        return getCoursesForYearKey(selectedYear);
    }, [getCoursesForYearKey, selectedYear]);

    const modalAvailableCourses = useMemo(() => {
        if (selectedYear !== "all" && selectedYear !== "") {
            const yearCourses = getCoursesForYearKey(selectedYear);
            const baseList =
                yearCourses.length > 0
                    ? yearCourses
                    : enrichedCourses.filter(
                          (c) =>
                              !c.primaryYear &&
                              (!Array.isArray(c.enrolledYears) ||
                                  c.enrolledYears.length === 0),
                      );

            if (editingAssignment && editingAssignment.course_id) {
                const exists = baseList.some(
                    (c) => String(c.id) === String(editingAssignment.course_id),
                );
                if (!exists) {
                    const currentCourseObj = enrichedCourses.find(
                        (c) =>
                            String(c.id) ===
                            String(editingAssignment.course_id),
                    );
                    if (currentCourseObj)
                        return [currentCourseObj, ...baseList];
                }
            }
            return baseList;
        }

        if (editingAssignment && editingAssignment.course_id) {
            const currentCourseObj = enrichedCourses.find(
                (c) => String(c.id) === String(editingAssignment.course_id),
            );
            if (currentCourseObj && currentCourseObj.primaryYear) {
                return getCoursesForYearKey(currentCourseObj.primaryYear);
            }
        }

        return enrichedCourses;
    }, [
        selectedYear,
        editingAssignment,
        enrichedCourses,
        getCoursesForYearKey,
    ]);

    const assignmentYearCounts = useMemo(() => {
        const counts = { all: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
        if (!Array.isArray(assignments)) return counts;

        counts.all = assignments.length;
        assignments.forEach((asg) => {
            const matchedCourse = enrichedCourses.find(
                (c) => String(c.id) === String(asg.course_id),
            );
            const yearsToCount =
                Array.isArray(matchedCourse?.enrolledYears) &&
                matchedCourse.enrolledYears.length > 0
                    ? matchedCourse.enrolledYears
                    : matchedCourse?.primaryYear
                      ? [String(matchedCourse.primaryYear)]
                      : (() => {
                            const fallbackY = detectStudentYearNum({
                                batch_year: `${asg.course?.year || ""} ${asg.course?.course_code || ""} ${
                                    asg.course?.course_name || ""
                                }`,
                            });
                            return fallbackY ? [fallbackY] : [];
                        })();

            yearsToCount.forEach((y) => {
                if (counts[y] !== undefined) counts[y] += 1;
            });
        });
        return counts;
    }, [assignments, enrichedCourses]);

    const activeCourseObj = useMemo(() => {
        if (selectedYear === "all" || !selectedCourse) return null;
        return (
            enrichedCourses.find(
                (c) => String(c.id) === String(selectedCourse),
            ) || null
        );
    }, [selectedYear, selectedCourse, enrichedCourses]);

    const assignmentsByYearAndCourse = useMemo(() => {
        if (!Array.isArray(assignments)) return [];
        return assignments.filter((assignment) => {
            const matchedCourse = enrichedCourses.find(
                (c) => String(c.id) === String(assignment.course_id),
            );

            if (selectedYear !== "all") {
                const courseYears =
                    Array.isArray(matchedCourse?.enrolledYears) &&
                    matchedCourse.enrolledYears.length > 0
                        ? matchedCourse.enrolledYears
                        : matchedCourse?.primaryYear
                          ? [String(matchedCourse.primaryYear)]
                          : (() => {
                                const fallbackY = detectStudentYearNum({
                                    batch_year: `${assignment.course?.year || ""} ${
                                        assignment.course?.course_code || ""
                                    } ${assignment.course?.course_name || ""}`,
                                });
                                return fallbackY ? [fallbackY] : [];
                            })();

                if (!courseYears.includes(String(selectedYear))) return false;
            }

            if (
                selectedYear !== "all" &&
                selectedCourse !== "" &&
                String(assignment.course_id) !== String(selectedCourse)
            ) {
                return false;
            }

            return true;
        });
    }, [assignments, enrichedCourses, selectedYear, selectedCourse]);

    const shiftCounts = useMemo(() => {
        let monFri = 0;
        let satSun = 0;
        assignmentsByYearAndCourse.forEach((asg) => {
            const matchedCourse = enrichedCourses.find(
                (c) => String(c.id) === String(asg.course_id),
            );
            if (doesAssignmentHaveShift(asg, "Monday-Friday", matchedCourse))
                monFri += 1;
            if (doesAssignmentHaveShift(asg, "Saturday-Sunday", matchedCourse))
                satSun += 1;
        });
        return {
            all: assignmentsByYearAndCourse.length,
            "Monday-Friday": monFri,
            "Saturday-Sunday": satSun,
        };
    }, [assignmentsByYearAndCourse, enrichedCourses, doesAssignmentHaveShift]);

    const filteredAssignments = useMemo(() => {
        const search = searchTerm.toLowerCase().trim();
        return assignmentsByYearAndCourse.filter((assignment) => {
            const matchedCourse = enrichedCourses.find(
                (c) => String(c.id) === String(assignment.course_id),
            );
            if (
                isSpecificShiftSelected &&
                !doesAssignmentHaveShift(
                    assignment,
                    selectedShift,
                    matchedCourse,
                )
            ) {
                return false;
            }
            if (!search) return true;
            const titleMatch = (assignment.title || "")
                .toLowerCase()
                .includes(search);
            const descMatch = (assignment.description || "")
                .toLowerCase()
                .includes(search);
            const courseMatch = (
                assignment.course?.course_name ||
                matchedCourse?.course_name ||
                ""
            )
                .toLowerCase()
                .includes(search);
            return titleMatch || descMatch || courseMatch;
        });
    }, [
        assignmentsByYearAndCourse,
        enrichedCourses,
        selectedShift,
        isSpecificShiftSelected,
        searchTerm,
        doesAssignmentHaveShift,
    ]);

    const resolveSubmissionStudentShift = useCallback(
        (sub) => {
            const directShift =
                sub?.student?.study_shift ||
                sub?.study_shift ||
                sub?.student?.shift;
            if (directShift) return normalizeShiftKey(directShift);

            const subUserId =
                sub?.student_id ||
                sub?.user_id ||
                sub?.student?.user_id ||
                sub?.student?.id;
            const subEmail = (sub?.student?.email || "").toLowerCase().trim();

            const matchedStd = (allStudents || []).find(
                (s) =>
                    (subUserId &&
                        (String(s.user_id) === String(subUserId) ||
                            String(s.id) === String(subUserId))) ||
                    (subEmail &&
                        (s.email || "").toLowerCase().trim() === subEmail),
            );

            return normalizeShiftKey(matchedStd?.study_shift);
        },
        [allStudents],
    );

    const resolveSubmissionStudentAvatar = useCallback(
        (sub) => {
            const directImg =
                sub?.student?.profile_image ||
                sub?.student?.user?.profile_image ||
                sub?.profile_image ||
                sub?.student_image;
            if (directImg) return directImg;

            const subUserId =
                sub?.student_id ||
                sub?.user_id ||
                sub?.student?.user_id ||
                sub?.student?.id;
            const subEmail = (sub?.student?.email || "").toLowerCase().trim();

            const matchedStd = (allStudents || []).find(
                (s) =>
                    (subUserId &&
                        (String(s.user_id) === String(subUserId) ||
                            String(s.id) === String(subUserId))) ||
                    (subEmail &&
                        (s.email || "").toLowerCase().trim() === subEmail),
            );

            return (
                matchedStd?.profile_image ||
                matchedStd?.user?.profile_image ||
                null
            );
        },
        [allStudents],
    );

    // ============================================================================
    // 📌 ផ្នែកទី៤៖ មុខងារបង្កើត កែប្រែ លុបកិច្ចការ (គាំទ្រភ្ជាប់ឯកសារ PDF/Word/ZIP)
    // ============================================================================
    const handleInputChange = (e) => {
        const { name, value } = e.target;
        if (formError) setFormError("");
        setFormData((prev) => ({ ...prev, [name]: value }));
    };

    const openAddModal = () => {
        setFormError("");
        setEditingAssignment(null);
        const defaultCourseId =
            selectedCourse ||
            (visibleCoursesForSelectedYear.length > 0
                ? String(visibleCoursesForSelectedYear[0].id)
                : "");

        setFormData({
            course_id: defaultCourseId,
            title: "",
            description: "",
            due_date: "",
            total_score: 20,
        });
        setAssignmentFile(null);
        setExistingFileName("");
        setRemoveExistingFile(false);
        setShowAddModal(true);
    };

    const openEditModal = (assignment) => {
        if (!assignment || isTempId(assignment.id)) return;
        setFormError("");
        setEditingAssignment(assignment);
        setFormData({
            course_id: assignment.course_id ? String(assignment.course_id) : "",
            title: assignment.title || "",
            description: assignment.description || "",
            due_date: toDatetimeLocalInput(assignment.due_date),
            total_score: formatCleanScore(assignment.total_score ?? 20),
        });
        setAssignmentFile(null);
        setExistingFileName(
            assignment.original_filename ||
                (assignment.file_path
                    ? String(assignment.file_path).split("/").pop()
                    : ""),
        );
        setRemoveExistingFile(false);
        setShowAddModal(true);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (isSubmitting) return;
        setFormError("");

        const cleanTitle = formData.title.trim();
        const cleanDesc = formData.description.trim();
        const cleanScore = parseFloat(formData.total_score) || 20;

        if (!cleanTitle || !formData.course_id) {
            setFormError(
                t(
                    "សូមបំពេញចំណងជើងកិច្ចការ និងជ្រើសរើសមុខវិជ្ជា!",
                    "Please fill in title and select a course!",
                ),
            );
            return;
        }

        const dueMs = toComparableTimeMs(formData.due_date);
        if (!formData.due_date || isNaN(dueMs)) {
            setFormError(
                t(
                    "សូមជ្រើសរើសថ្ងៃកំណត់ការដាក់កិច្ចការឱ្យបានត្រឹមត្រូវ!",
                    "Please select a valid due date!",
                ),
            );
            return;
        }

        const exactDueStr = toBackendDateTime(formData.due_date);
        const targetCourse = enrichedCourses.find(
            (c) => String(c.id) === String(formData.course_id),
        );
        const courseName = targetCourse?.course_name || "";

        const formSnapshot = { ...formData };
        const editingSnapshot = editingAssignment;
        const fileSnapshot = assignmentFile;
        const existingFileNameSnapshot = existingFileName;
        const removeFileSnapshot = removeExistingFile;

        const fd = new FormData();
        fd.append("course_id", formData.course_id);
        fd.append("title", cleanTitle);
        fd.append("description", cleanDesc);
        fd.append("due_date", exactDueStr);
        fd.append("total_score", String(cleanScore));

        if (fileSnapshot) {
            fd.append("file", fileSnapshot);
        }
        if (editingSnapshot && removeFileSnapshot && !fileSnapshot) {
            fd.append("remove_file", "1");
        }

        const optimisticFilePath = fileSnapshot
            ? URL.createObjectURL(fileSnapshot)
            : removeFileSnapshot
              ? null
              : editingSnapshot?.file_path || null;
        const optimisticFileName = fileSnapshot
            ? fileSnapshot.name
            : removeFileSnapshot
              ? null
              : existingFileNameSnapshot ||
                editingSnapshot?.original_filename ||
                null;

        // ✅ បិទផ្ទាំង Modal ភ្លាមៗក្នុង 0ms
        setShowAddModal(false);
        setEditingAssignment(null);
        setAssignmentFile(null);
        setExistingFileName("");
        setRemoveExistingFile(false);

        // ------------------------------------------------------------------
        // ករណីទី ១៖ កែប្រែកិច្ចការ (0ms Instant Edit)
        // ------------------------------------------------------------------
        if (editingSnapshot) {
            const assignmentId = editingSnapshot.id;
            const optimisticUpdated = {
                ...editingSnapshot,
                course_id: formSnapshot.course_id,
                title: cleanTitle,
                description: cleanDesc,
                due_date: exactDueStr,
                total_score: cleanScore,
                file_path: optimisticFilePath,
                original_filename: optimisticFileName,
                course: targetCourse || editingSnapshot.course,
            };

            setAssignments((prev) => {
                const updated = prev.map((a) =>
                    String(a.id) === String(assignmentId)
                        ? optimisticUpdated
                        : a,
                );
                ASSIGNMENTS_MEM_CACHE.assignments = updated;
                ASSIGNMENTS_MEM_CACHE.lastSyncedAt = Date.now();
                safeSaveAssignmentsCache(currentTeacherId, updated);
                return updated;
            });

            pendingBgSyncRef.current += 1;
            try {
                fd.append("_method", "PUT");
                const res = await api.post(
                    `/teacher/assignments/${assignmentId}`,
                    fd,
                    {
                        headers: { "Content-Type": undefined },
                    },
                );
                const serverData =
                    res.data?.data || res.data?.assignment || res.data;

                if (serverData && typeof serverData === "object") {
                    setAssignments((prev) => {
                        const synced = prev.map((a) =>
                            String(a.id) === String(assignmentId)
                                ? {
                                      ...optimisticUpdated,
                                      ...serverData,
                                      submissions_count:
                                          serverData.submissions_count ??
                                          editingSnapshot.submissions_count ??
                                          0,
                                      course:
                                          serverData.course ||
                                          targetCourse ||
                                          a.course,
                                  }
                                : a,
                        );
                        ASSIGNMENTS_MEM_CACHE.assignments = synced;
                        ASSIGNMENTS_MEM_CACHE.lastSyncedAt = Date.now();
                        safeSaveAssignmentsCache(currentTeacherId, synced);
                        return synced;
                    });
                }

                pushLocalNotification({
                    titleKm: "បានកែប្រែកិច្ចការសិស្ស",
                    titleEn: "Assignment Updated",
                    descKm: `កិច្ចការ «${cleanTitle}» ${courseName ? `(${courseName})` : ""} ត្រូវបានកែប្រែដោយជោគជ័យ។`,
                    descEn: `Assignment "${cleanTitle}" was updated successfully.`,
                    category: "assignment",
                    link: "/assignments",
                });
            } catch (error) {
                console.error("Update assignment error:", error);
                setAssignments((prev) => {
                    const rolledBack = prev.map((a) =>
                        String(a.id) === String(assignmentId)
                            ? editingSnapshot
                            : a,
                    );
                    ASSIGNMENTS_MEM_CACHE.assignments = rolledBack;
                    safeSaveAssignmentsCache(currentTeacherId, rolledBack);
                    return rolledBack;
                });

                const errMsg =
                    error.response?.data?.message ||
                    t(
                        "មិនអាចកែប្រែកិច្ចការបានទេ សូមពិនិត្យទំហំឯកសារ ឬព្យាយាមម្ដងទៀត!",
                        "Could not update assignment, please check file size or try again!",
                    );
                setEditingAssignment(editingSnapshot);
                setFormData(formSnapshot);
                setAssignmentFile(fileSnapshot);
                setExistingFileName(existingFileNameSnapshot);
                setRemoveExistingFile(removeFileSnapshot);
                setFormError(String(errMsg));
                setShowAddModal(true);
            } finally {
                pendingBgSyncRef.current = Math.max(
                    0,
                    pendingBgSyncRef.current - 1,
                );
            }
            return;
        }

        // ------------------------------------------------------------------
        // ករណីទី ២៖ បង្កើតកិច្ចការថ្មី (0ms Instant Create)
        // ------------------------------------------------------------------
        const tempId = `temp_asg_${Date.now()}`;
        const optimisticNew = {
            id: tempId,
            submissions_count: 0,
            course_id: formSnapshot.course_id,
            title: cleanTitle,
            description: cleanDesc,
            due_date: exactDueStr,
            total_score: cleanScore,
            file_path: optimisticFilePath,
            original_filename: optimisticFileName,
            course: targetCourse || null,
        };

        setAssignments((prev) => {
            const updated = [optimisticNew, ...prev];
            ASSIGNMENTS_MEM_CACHE.assignments = updated;
            ASSIGNMENTS_MEM_CACHE.lastSyncedAt = Date.now();
            return updated;
        });

        pendingBgSyncRef.current += 1;
        try {
            const res = await api.post("/teacher/assignments", fd, {
                headers: { "Content-Type": undefined },
            });
            const serverData =
                res.data?.data || res.data?.assignment || res.data;
            const createdAsg = {
                ...optimisticNew,
                ...(serverData && typeof serverData === "object"
                    ? serverData
                    : {}),
                submissions_count: serverData?.submissions_count ?? 0,
                course: serverData?.course || targetCourse || null,
            };

            setAssignments((prev) => {
                const synced = prev.map((a) =>
                    a.id === tempId ? createdAsg : a,
                );
                ASSIGNMENTS_MEM_CACHE.assignments = synced;
                ASSIGNMENTS_MEM_CACHE.lastSyncedAt = Date.now();
                safeSaveAssignmentsCache(currentTeacherId, synced);
                return synced;
            });

            pushLocalNotification({
                titleKm: "បានបង្កើតកិច្ចការថ្មី",
                titleEn: "New Assignment Created",
                descKm: `បានដាក់កិច្ចការថ្មី «${cleanTitle}» (${cleanScore} ពិន្ទុ) សម្រាប់មុខវិជ្ជា «${courseName || "—"}»។`,
                descEn: `Created new assignment "${cleanTitle}" (${cleanScore} pts).`,
                category: "assignment",
                link: "/assignments",
            });
        } catch (error) {
            console.error("Create assignment error:", error);
            setAssignments((prev) => {
                const rolledBack = prev.filter((a) => a.id !== tempId);
                ASSIGNMENTS_MEM_CACHE.assignments = rolledBack;
                return rolledBack;
            });

            const errMsg =
                error.response?.data?.message ||
                t(
                    "មិនអាចបង្កើតកិច្ចការបានទេ សូមពិនិត្យទំហំឯកសារ ឬព្យាយាមម្ដងទៀត!",
                    "Could not create assignment, please check file size or try again!",
                );
            setEditingAssignment(null);
            setFormData(formSnapshot);
            setAssignmentFile(fileSnapshot);
            setExistingFileName("");
            setRemoveExistingFile(false);
            setFormError(String(errMsg));
            setShowAddModal(true);
        } finally {
            pendingBgSyncRef.current = Math.max(
                0,
                pendingBgSyncRef.current - 1,
            );
        }
    };

    const handleDeleteClick = (assignment) => {
        if (!assignment || isTempId(assignment.id)) return;
        setDeleteError("");
        setSelectedAssignment(assignment);
        setShowDeleteModal(true);
    };

    const confirmDelete = async () => {
        if (!selectedAssignment || isTempId(selectedAssignment.id)) return;

        const targetAssignment = selectedAssignment;
        const deletedId = targetAssignment.id;
        const deletedTitle = targetAssignment.title;
        const originalIndex = assignments.findIndex(
            (a) => String(a.id) === String(deletedId),
        );

        setShowDeleteModal(false);
        setSelectedAssignment(null);
        setDeleteError("");

        setAssignments((prev) => {
            const updated = prev.filter(
                (a) => String(a.id) !== String(deletedId),
            );
            ASSIGNMENTS_MEM_CACHE.assignments = updated;
            ASSIGNMENTS_MEM_CACHE.lastSyncedAt = Date.now();
            safeSaveAssignmentsCache(currentTeacherId, updated);
            return updated;
        });

        pendingBgSyncRef.current += 1;
        try {
            await api.delete(`/teacher/assignments/${deletedId}`);

            pushLocalNotification({
                titleKm: "បានលុបកិច្ចការសិស្ស",
                titleEn: "Assignment Deleted",
                descKm: `កិច្ចការ «${deletedTitle}» ត្រូវបានលុបចេញពីប្រព័ន្ធរួចរាល់។`,
                descEn: `Assignment "${deletedTitle}" has been removed.`,
                category: "assignment",
                link: "/assignments",
            });
        } catch (error) {
            console.error("Delete assignment error:", error);
            setAssignments((prev) => {
                if (prev.some((a) => String(a.id) === String(deletedId)))
                    return prev;
                const restored = [...prev];
                const insertAt =
                    originalIndex >= 0 && originalIndex <= restored.length
                        ? originalIndex
                        : 0;
                restored.splice(insertAt, 0, targetAssignment);
                ASSIGNMENTS_MEM_CACHE.assignments = restored;
                safeSaveAssignmentsCache(currentTeacherId, restored);
                return restored;
            });

            const errMsg =
                error.response?.data?.message ||
                t(
                    "មិនអាចលុបកិច្ចការនេះបានទេ សូមពិនិត្យម្ដងទៀត!",
                    "Failed to delete this assignment!",
                );
            setSelectedAssignment(targetAssignment);
            setDeleteError(String(errMsg));
            setShowDeleteModal(true);
        } finally {
            pendingBgSyncRef.current = Math.max(
                0,
                pendingBgSyncRef.current - 1,
            );
        }
    };

    const initGradingState = (subs) => {
        const initialGrading = {};
        subs.forEach((sub) => {
            initialGrading[sub.id] = {
                score:
                    sub.score !== null && sub.score !== undefined
                        ? sub.score
                        : "",
                feedback: sub.feedback || "",
                isSaving: false,
            };
        });
        setGradingData(initialGrading);
    };

    const openSubmissionsModal = async (assignment) => {
        if (!assignment || isTempId(assignment.id)) return;
        setViewingAssignment(assignment);
        setShowSubmissionsModal(true);
        setSubmissionSearch("");
        setStatusFilter("all");
        setSubmissionShiftFilter(
            selectedShift !== "all" ? selectedShift : "all",
        );

        const memSubs =
            ASSIGNMENTS_MEM_CACHE.submissionsByAssignment[assignment.id];
        if (Array.isArray(memSubs)) {
            setSubmissions(memSubs);
            initGradingState(memSubs);
        } else {
            try {
                const cachedSubs =
                    sessionStorage.getItem(
                        getSubmissionsCacheKey(currentTeacherId, assignment.id),
                    ) ||
                    localStorage.getItem(
                        getSubmissionsCacheKey(currentTeacherId, assignment.id),
                    );
                if (cachedSubs) {
                    const parsed = JSON.parse(cachedSubs);
                    setSubmissions(parsed);
                    initGradingState(parsed);
                    ASSIGNMENTS_MEM_CACHE.submissionsByAssignment[
                        assignment.id
                    ] = parsed;
                } else {
                    setSubmissions([]);
                }
            } catch {
                setSubmissions([]);
            }
        }

        try {
            const response = await api.get(
                `/teacher/assignments/${assignment.id}/submissions`,
            );
            const subs =
                response.data?.submissions || response.data?.data || [];
            const validSubs = Array.isArray(subs) ? subs : [];
            setSubmissions(validSubs);
            initGradingState(validSubs);
            ASSIGNMENTS_MEM_CACHE.submissionsByAssignment[assignment.id] =
                validSubs;

            // ✅ Update ចំនួនសិស្សដាក់កិច្ចការក្នុងតារាងភ្លាមៗឱ្យត្រូវតាមចំនួនពិត
            setAssignments((prev) => {
                const updated = prev.map((a) =>
                    a.id === assignment.id
                        ? { ...a, submissions_count: validSubs.length }
                        : a,
                );
                ASSIGNMENTS_MEM_CACHE.assignments = updated;
                return updated;
            });

            runWhenIdle(() => {
                try {
                    const slimSubsStr = JSON.stringify(
                        stripHeavySubmissionsForCache(validSubs),
                    );
                    sessionStorage.setItem(
                        getSubmissionsCacheKey(currentTeacherId, assignment.id),
                        slimSubsStr,
                    );
                    localStorage.setItem(
                        getSubmissionsCacheKey(currentTeacherId, assignment.id),
                        slimSubsStr,
                    );
                } catch {}
            });
        } catch (error) {
            console.error("Fetch submissions error:", error);
        }
    };

    const handleGradeChange = (submissionId, field, rawValue) => {
        let value = rawValue;
        if (field === "score" && value !== "" && viewingAssignment) {
            const maxScore = parseFloat(viewingAssignment.total_score) || 20;
            const num = parseFloat(value);
            if (!isNaN(num)) {
                if (num > maxScore) value = String(maxScore);
                else if (num < 0) value = "0";
            }
        }

        setGradingData((prev) => ({
            ...prev,
            [submissionId]: {
                ...prev[submissionId],
                [field]: value,
            },
        }));
    };

    const handleSaveGrade = async (submissionId) => {
        const currentGrade = gradingData[submissionId];
        if (!currentGrade || currentGrade.isSaving) return;

        const targetSub = submissions.find(
            (s) => String(s.id) === String(submissionId),
        );
        if (!targetSub) return;
        const studentName = getStudentDisplayName(targetSub?.student);
        const activeAssignment = viewingAssignment;
        const previousSubSnapshot = { ...targetSub };

        const payload = {
            score:
                currentGrade.score !== ""
                    ? parseFloat(currentGrade.score)
                    : null,
            feedback: currentGrade.feedback || null,
        };

        const persistSubsAndClearScores = (subsList) => {
            if (!activeAssignment) return;
            ASSIGNMENTS_MEM_CACHE.submissionsByAssignment[activeAssignment.id] =
                subsList;
            runWhenIdle(() => {
                try {
                    const slimSubsStr = JSON.stringify(
                        stripHeavySubmissionsForCache(subsList),
                    );
                    sessionStorage.setItem(
                        getSubmissionsCacheKey(
                            currentTeacherId,
                            activeAssignment.id,
                        ),
                        slimSubsStr,
                    );
                    localStorage.setItem(
                        getSubmissionsCacheKey(
                            currentTeacherId,
                            activeAssignment.id,
                        ),
                        slimSubsStr,
                    );
                    if (activeAssignment.course_id) {
                        [
                            `cached_teacher_course_scores_v8_${currentTeacherId}_${activeAssignment.course_id}`,
                            `cached_teacher_course_scores_v9_${currentTeacherId}_${activeAssignment.course_id}`,
                        ].forEach((k) => {
                            try {
                                sessionStorage.removeItem(k);
                                localStorage.removeItem(k);
                            } catch {}
                        });
                    }
                } catch {}
            });
        };

        // ✅ អាប់ដេតពិន្ទុលើអេក្រង់ + Cache ភ្លាមៗក្នុង 0ms
        const optimisticSubs = submissions.map((sub) =>
            String(sub.id) === String(submissionId)
                ? { ...sub, score: payload.score, feedback: payload.feedback }
                : sub,
        );
        setSubmissions(optimisticSubs);
        persistSubsAndClearScores(optimisticSubs);

        pendingBgSyncRef.current += 1;
        try {
            const response = await api.put(
                `/teacher/submissions/${submissionId}/grade`,
                payload,
            );
            const serverSub = response.data?.submission;

            if (serverSub) {
                setSubmissions((prev) => {
                    const syncedSubs = prev.map((sub) =>
                        String(sub.id) === String(submissionId)
                            ? {
                                  ...sub,
                                  score: serverSub.score ?? payload.score,
                                  feedback:
                                      serverSub.feedback ?? payload.feedback,
                              }
                            : sub,
                    );
                    persistSubsAndClearScores(syncedSubs);
                    return syncedSubs;
                });
            }

            pushLocalNotification({
                titleKm: "បានដាក់ពិន្ទុកិច្ចការសិស្ស",
                titleEn: "Assignment Submission Graded",
                descKm: `បានដាក់ពិន្ទុ ${formatCleanScore(payload.score ?? 0)} ពិន្ទុ ជូនសិស្ស «${studentName}» សម្រាប់កិច្ចការ «${activeAssignment?.title || ""}»។`,
                descEn: `Graded "${studentName}" (${formatCleanScore(payload.score ?? 0)} pts) for "${activeAssignment?.title || ""}".`,
                category: "assignment",
                link: "/assignments",
            });
        } catch (error) {
            console.error("Save grade error:", error);
            setSubmissions((prev) => {
                const rolledBack = prev.map((sub) =>
                    String(sub.id) === String(submissionId)
                        ? previousSubSnapshot
                        : sub,
                );
                persistSubsAndClearScores(rolledBack);
                return rolledBack;
            });
            setGradingData((prev) => ({
                ...prev,
                [submissionId]: {
                    score:
                        previousSubSnapshot.score !== null &&
                        previousSubSnapshot.score !== undefined
                            ? previousSubSnapshot.score
                            : "",
                    feedback: previousSubSnapshot.feedback || "",
                    isSaving: false,
                },
            }));
        } finally {
            pendingBgSyncRef.current = Math.max(
                0,
                pendingBgSyncRef.current - 1,
            );
        }
    };

    // ============================================================================
    // 📌 ផ្នែកទី៥៖ អនុគមន៍ជំនួយ និងការនាំចេញឯកសារ Excel (.xlsx)
    // ============================================================================
    const getFileUrl = (fileOrSub, isAssignmentAttachment = false) => {
        const rawPath =
            typeof fileOrSub === "object" && fileOrSub !== null
                ? fileOrSub.file_path || fileOrSub.file_url || ""
                : fileOrSub;
        const itemId =
            typeof fileOrSub === "object" && fileOrSub !== null
                ? fileOrSub.id
                : null;

        if (!rawPath || typeof rawPath !== "string") return "#";
        const trimmed = rawPath.trim();
        if (!trimmed) return "#";
        if (
            trimmed.startsWith("http://") ||
            trimmed.startsWith("https://") ||
            trimmed.startsWith("//") ||
            trimmed.startsWith("data:") ||
            trimmed.startsWith("blob:")
        ) {
            return trimmed;
        }
        const backendBase = (
            import.meta.env.VITE_API_URL ||
            api.defaults?.baseURL ||
            "http://localhost:8000/api"
        ).replace(/\/api\/?$/, "");
        const cleanPath = trimmed
            .replace(/^\/?storage\//, "")
            .replace(/^\/+/, "");
        if (isAssignmentAttachment) {
            return `${backendBase}/api/download-file?path=${encodeURIComponent(cleanPath)}${
                itemId ? `&assignment_id=${encodeURIComponent(itemId)}` : ""
            }`;
        }
        return `${backendBase}/api/download-file?path=${encodeURIComponent(cleanPath)}${
            itemId ? `&submission_id=${encodeURIComponent(itemId)}` : ""
        }`;
    };

    const closePreviewModal = useCallback(() => {
    setPreviewModal((prev) => {
      if (prev.blobUrl && prev.isObjectUrl) {
        try {
          URL.revokeObjectURL(prev.blobUrl);
        } catch {}
      }
      return {
        open: false,
        loading: false,
        title: '',
        blobUrl: null,
        isObjectUrl: false,
        mimeType: '',
        error: '',
      };
    });
  }, []);

  const handlePreviewAssignmentFile = async (assignment) => {
    if (!assignment?.file_path) return;
    const rawPath = String(assignment.file_path).trim();
    const fileName =
      assignment.original_filename || rawPath.split('/').pop() || t('ឯកសារភ្ជាប់', 'Attachment');
    const lowerName = fileName.toLowerCase();

    // សម្អាត Blob URL ចាស់បើមាន
    if (previewModal.blobUrl && previewModal.isObjectUrl) {
      try {
        URL.revokeObjectURL(previewModal.blobUrl);
      } catch {}
    }

    // បើជា blob: (ទើប Upload ថ្មី) ឬ data: បើកមើលផ្ទាល់ភ្លាម
    if (rawPath.startsWith('blob:') || rawPath.startsWith('data:')) {
      const guessedMime = lowerName.endsWith('.pdf')
        ? 'application/pdf'
        : /\.(png|jpe?g|gif|webp)$/i.test(lowerName)
        ? 'image/*'
        : '';
      setPreviewModal({
        open: true,
        loading: false,
        title: fileName,
        blobUrl: rawPath,
        isObjectUrl: false,
        mimeType: guessedMime,
        error: '',
      });
      return;
    }

    setPreviewModal({
      open: true,
      loading: true,
      title: fileName,
      blobUrl: null,
      isObjectUrl: false,
      mimeType: '',
      error: '',
    });

    try {
      const cleanPath = rawPath.replace(/^\/?storage\//, '').replace(/^\/+/, '');
      const res = await api.get('/download-file', {
        params: {
          path: cleanPath,
          ...(assignment.id && !isTempId(assignment.id) ? { assignment_id: assignment.id } : {}),
        },
        responseType: 'blob',
      });

      const contentType =
        res.headers?.['content-type'] ||
        res.data?.type ||
        (lowerName.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
      const blob = new Blob([res.data], { type: contentType });
      const objectUrl = URL.createObjectURL(blob);

      setPreviewModal({
        open: true,
        loading: false,
        title: fileName,
        blobUrl: objectUrl,
        isObjectUrl: true,
        mimeType: contentType,
        error: '',
      });
    } catch (err) {
      console.error('Preview assignment file error:', err);
      setPreviewModal((prev) => ({
        ...prev,
        loading: false,
        error: t(
          'មិនអាចបើកមើលឯកសារនេះបានទេ សូមពិនិត្យម្ដងទៀត!',
          'Unable to preview this file. Please try again!'
        ),
      }));
    }
  };

    const getProfileImageUrl = useCallback((imagePath) => {
        if (!imagePath || typeof imagePath !== "string") return null;
        const trimmed = imagePath.trim();
        if (!trimmed) return null;
        if (
            trimmed.startsWith("data:") ||
            trimmed.startsWith("http://") ||
            trimmed.startsWith("https://") ||
            trimmed.startsWith("blob:")
        ) {
            return trimmed;
        }
        const baseUrl = (
            import.meta.env.VITE_API_URL || "http://localhost:8000"
        ).replace(/\/api\/?$/, "");
        const cleanPath = trimmed
            .replace(/^\/?storage\//, "")
            .replace(/^\/+/, "");
        return `${baseUrl}/storage/${cleanPath}`;
    }, []);

    const getStudentDisplayName = (student) => {
        if (!student) return "Unknown";
        if (student.name) return student.name;
        const full =
            `${student.first_name || ""} ${student.last_name || ""}`.trim();
        return full || "Unknown";
    };

    const getGenderLabel = (gender) => {
        const g = (gender || "").toString().trim().toLowerCase();
        if (language === "km") {
            if (g === "male" || g === "m" || g === "ប្រុស") return "ប្រុស";
            if (g === "female" || g === "f" || g === "ស្រី") return "ស្រី";
            return gender ? "ផ្សេងៗ" : "";
        }
        if (g === "male" || g === "m" || g === "ប្រុស") return "Male";
        if (g === "female" || g === "f" || g === "ស្រី") return "Female";
        return gender || "";
    };

    const isFemaleGender = (gender) => {
        const g = (gender || "").toString().trim().toLowerCase();
        return g === "female" || g === "f" || g === "ស្រី";
    };

    const formatCleanScore = (val) => {
        if (val === null || val === undefined || val === "") return 20;
        const num = Number(val);
        return isNaN(num) ? val : Math.round(num * 100) / 100;
    };

    const formatDate = (dateString) => {
        const parts = extractExactDateTimeParts(dateString);
        if (!parts) return "—";

        const khMonths = [
            "មករា",
            "កុម្ភៈ",
            "មីនា",
            "មេសា",
            "ឧសភា",
            "មិថុនា",
            "កក្កដា",
            "សីហា",
            "កញ្ញា",
            "តុលា",
            "វិច្ឆិកា",
            "ធ្នូ",
        ];
        const enMonths = [
            "Jan",
            "Feb",
            "Mar",
            "Apr",
            "May",
            "Jun",
            "Jul",
            "Aug",
            "Sep",
            "Oct",
            "Nov",
            "Dec",
        ];

        const day = String(parts.day).padStart(2, "0");
        const year = parts.year;
        let hours = parts.hour;
        const minutes = String(parts.minute).padStart(2, "0");

        if (language === "km") {
            const month = khMonths[parts.month - 1] || "";
            const period = hours >= 12 ? "ល្ងាច" : "ព្រឹក";
            hours = hours % 12 || 12;
            return `${day} ${month} ${year}, ${String(hours).padStart(2, "0")}:${minutes} ${period}`;
        }

        const month = enMonths[parts.month - 1] || "";
        const period = hours >= 12 ? "PM" : "AM";
        hours = hours % 12 || 12;
        return `${month} ${day}, ${year}, ${String(hours).padStart(2, "0")}:${minutes} ${period}`;
    };

    const applyExcelStyling = (
        XLSX,
        worksheet,
        colWidths = [],
        textColumnIndices = [],
    ) => {
        if (!worksheet || !worksheet["!ref"]) return;
        const range = XLSX.utils.decode_range(worksheet["!ref"]);

        for (let R = range.s.r; R <= range.e.r; ++R) {
            for (let C = range.s.c; C <= range.e.c; ++C) {
                const cellAddress = XLSX.utils.encode_cell({ r: R, c: C });
                if (!worksheet[cellAddress])
                    worksheet[cellAddress] = { t: "s", v: "" };

                const isHeader = R === 0;
                const isTextCol = !isHeader && textColumnIndices.includes(C);

                if (isTextCol) {
                    worksheet[cellAddress].t = "s";
                    worksheet[cellAddress].z = "@";
                    if (
                        worksheet[cellAddress].v !== undefined &&
                        worksheet[cellAddress].v !== null
                    ) {
                        worksheet[cellAddress].v = String(
                            worksheet[cellAddress].v,
                        );
                    }
                }

                worksheet[cellAddress].s = {
                    font: {
                        name: "Khmer OS Siemreap",
                        sz: isHeader ? 11 : 10,
                        bold: isHeader,
                        color: { rgb: isHeader ? "FFFFFF" : "1E293B" },
                    },
                    fill: {
                        fgColor: {
                            rgb: isHeader
                                ? "1E3A8A"
                                : R % 2 === 1
                                  ? "FFFFFF"
                                  : "F8FAFC",
                        },
                    },
                    alignment: {
                        vertical: "center",
                        horizontal: isHeader ? "center" : "left",
                        wrapText: true,
                    },
                    ...(isTextCol ? { numFmt: "@" } : {}),
                    border: {
                        top: { style: "thin", color: { rgb: "CBD5E1" } },
                        bottom: { style: "thin", color: { rgb: "CBD5E1" } },
                        left: { style: "thin", color: { rgb: "CBD5E1" } },
                        right: { style: "thin", color: { rgb: "CBD5E1" } },
                    },
                };
            }
        }

        if (colWidths.length > 0) worksheet["!cols"] = colWidths;
        const rows = [];
        for (let R = range.s.r; R <= range.e.r; ++R) {
            rows.push({ hpt: R === 0 ? 28 : 22 });
        }
        worksheet["!rows"] = rows;
    };

    const handleExportAssignmentsExcel = async () => {
        if (filteredAssignments.length === 0) return;
        const { default: XLSX } = await import("xlsx-js-style");

        const exportData = filteredAssignments.map((item, idx) => {
            const matchedCourse = enrichedCourses.find(
                (c) => String(c.id) === String(item.course_id),
            );
            const shiftLabels = (matchedCourse?.shiftsList || ["Monday-Friday"])
                .map((sh) => getStudyShiftLabel(sh))
                .join(", ");

            return {
                "ល.រ": idx + 1,
                ចំណងជើងកិច្ចការ: item.title || "—",
                មុខវិជ្ជា:
                    item.course?.course_name ||
                    matchedCourse?.course_name ||
                    "—",
                វេនសិក្សា: shiftLabels || "—",
                ថ្ងៃកំណត់: formatDate(item.due_date),
                ពិន្ទុសរុប: `${formatCleanScore(item.total_score ?? 20)} ${t("ពិន្ទុ", "pts")}`,
                ចំនួនសិស្សដាក់កិច្ចការ: item.submissions_count || 0,
                ឯកសារភ្ជាប់:
                    item.original_filename ||
                    (item.file_path ? "មានឯកសារ" : "—"),
                ការពិពណ៌នា: item.description || "—",
            };
        });

        const worksheet = XLSX.utils.json_to_sheet(exportData);
        applyExcelStyling(
            XLSX,
            worksheet,
            [
                { wch: 8 },
                { wch: 28 },
                { wch: 24 },
                { wch: 18 },
                { wch: 26 },
                { wch: 14 },
                { wch: 22 },
                { wch: 24 },
                { wch: 36 },
            ],
            [],
        );

        const yearSuffix = selectedYear !== "all" ? `_Year${selectedYear}` : "";
        const courseSuffix = activeCourseObj?.course_code
            ? `_${activeCourseObj.course_code}`
            : "";
        const shiftSuffix = isSpecificShiftSelected ? `_${selectedShift}` : "";
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Assignments");
        XLSX.writeFile(
            workbook,
            `Teacher_Assignments${yearSuffix}${courseSuffix}${shiftSuffix}_${new Date().toISOString().slice(0, 10)}.xlsx`,
        );

        pushLocalNotification({
            titleKm: "បាននាំចេញបញ្ជីកិច្ចការទៅ Excel",
            titleEn: "Assignments Exported to Excel",
            descKm: `បញ្ជីកិច្ចការចំនួន ${filteredAssignments.length} ត្រូវបានទាញយកជាឯកសារ Excel ជោគជ័យ។`,
            descEn: `Exported ${filteredAssignments.length} assignments to Excel.`,
            category: "export",
            link: "/assignments",
        });
    };

    const handleExportSubmissionsExcel = async () => {
        if (!viewingAssignment || submissions.length === 0) return;
        const { default: XLSX } = await import("xlsx-js-style");
        const dueTimeMs = toComparableTimeMs(viewingAssignment.due_date);

        const exportData = submissions.map((sub, idx) => {
            const subTimeMs = toComparableTimeMs(sub.submitted_at);
            const isLate =
                !isNaN(dueTimeMs) && !isNaN(subTimeMs) && subTimeMs > dueTimeMs;
            const currentScore =
                gradingData[sub.id]?.score !== undefined &&
                gradingData[sub.id]?.score !== ""
                    ? `${formatCleanScore(gradingData[sub.id].score)} ${t("ពិន្ទុ", "pts")}`
                    : sub.score !== null && sub.score !== undefined
                      ? `${formatCleanScore(sub.score)} ${t("ពិន្ទុ", "pts")}`
                      : "—";
            const currentFeedback =
                gradingData[sub.id]?.feedback !== undefined
                    ? gradingData[sub.id].feedback
                    : sub.feedback || "—";

            return {
                "ល.រ": idx + 1,
                ឈ្មោះសិស្ស: getStudentDisplayName(sub.student),
                ភេទ: getGenderLabel(sub.student?.gender) || "—",
                វេនសិក្សា: getStudyShiftLabel(
                    resolveSubmissionStudentShift(sub),
                ),
                អ៊ីមែល: sub.student?.email || "—",
                ថ្ងៃដាក់កិច្ចការ: formatDate(sub.submitted_at),
                ស្ថានភាព: isLate
                    ? t("យឺត (Late)", "Late")
                    : t("ទាន់ពេល (On Time)", "On Time"),
                ពិន្ទុទទួលបាន: currentScore,
                មតិយោបល់: currentFeedback,
            };
        });

        const worksheet = XLSX.utils.json_to_sheet(exportData);
        applyExcelStyling(
            XLSX,
            worksheet,
            [
                { wch: 8 },
                { wch: 24 },
                { wch: 10 },
                { wch: 16 },
                { wch: 28 },
                { wch: 24 },
                { wch: 18 },
                { wch: 16 },
                { wch: 32 },
            ],
            [],
        );

        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Submissions");
        const safeTitle = (viewingAssignment.title || "Assignment").replace(
            /[\\/:*?"<>|\s]+/g,
            "_",
        );
        XLSX.writeFile(
            workbook,
            `Submissions_${safeTitle}_${new Date().toISOString().slice(0, 10)}.xlsx`,
        );

        pushLocalNotification({
            titleKm: "បាននាំចេញលទ្ធផលកិច្ចការសិស្សទៅ Excel",
            titleEn: "Assignment Submissions Exported to Excel",
            descKm: `បញ្ជីសិស្សដាក់កិច្ចការ «${viewingAssignment.title}» (${submissions.length} នាក់) ត្រូវបានទាញយកជា Excel ជោគជ័យ។`,
            descEn: `Exported submissions for "${viewingAssignment.title}" (${submissions.length} students) to Excel.`,
            category: "export",
            link: "/assignments",
        });
    };

    const yearCardsConfig = [
        {
            key: "all",
            titleKm: "កិច្ចការសរុប",
            titleEn: "Total Assignments",
            subtitleKm: "គ្រប់ឆ្នាំសិក្សាទាំងអស់",
            subtitleEn: "All Academic Years",
            count: assignmentYearCounts.all,
            activeGradient:
                "from-blue-600 to-indigo-700 text-white border-blue-600 shadow-blue-500/20",
            iconBgActive: "bg-white/20 text-white",
            iconBgInactive:
                "bg-blue-50 text-blue-600 border-blue-100 asg-pill-blue",
        },
        {
            key: "1",
            titleKm: "កិច្ចការឆ្នាំទី១",
            titleEn: "Year 1 Assignments",
            subtitleKm: "កម្រិតឆ្នាំសិក្សាទី ១",
            subtitleEn: "First Year Level",
            count: assignmentYearCounts["1"],
            activeGradient:
                "from-emerald-600 to-teal-700 text-white border-emerald-600 shadow-emerald-500/20",
            iconBgActive: "bg-white/20 text-white",
            iconBgInactive:
                "bg-emerald-50 text-emerald-600 border-emerald-100 asg-pill-emerald",
        },
        {
            key: "2",
            titleKm: "កិច្ចការឆ្នាំទី២",
            titleEn: "Year 2 Assignments",
            subtitleKm: "កម្រិតឆ្នាំសិក្សាទី ២",
            subtitleEn: "Second Year Level",
            count: assignmentYearCounts["2"],
            activeGradient:
                "from-indigo-600 to-violet-700 text-white border-indigo-600 shadow-indigo-500/20",
            iconBgActive: "bg-white/20 text-white",
            iconBgInactive:
                "bg-indigo-50 text-indigo-600 border-indigo-100 asg-pill-indigo",
        },
        {
            key: "3",
            titleKm: "កិច្ចការឆ្នាំទី៣",
            titleEn: "Year 3 Assignments",
            subtitleKm: "កម្រិតឆ្នាំសិក្សាទី ៣",
            subtitleEn: "Third Year Level",
            count: assignmentYearCounts["3"],
            activeGradient:
                "from-amber-500 to-orange-600 text-white border-amber-500 shadow-amber-500/20",
            iconBgActive: "bg-white/20 text-white",
            iconBgInactive:
                "bg-amber-50 text-amber-600 border-amber-100 asg-pill-amber",
        },
        {
            key: "4",
            titleKm: "កិច្ចការឆ្នាំទី៤",
            titleEn: "Year 4 Assignments",
            subtitleKm: "កម្រិតឆ្នាំសិក្សាទី ៤",
            subtitleEn: "Fourth Year Level",
            count: assignmentYearCounts["4"],
            activeGradient:
                "from-rose-600 to-pink-700 text-white border-rose-600 shadow-rose-500/20",
            iconBgActive: "bg-white/20 text-white",
            iconBgInactive:
                "bg-rose-50 text-rose-600 border-rose-100 asg-pill-rose",
        },
    ];

    const canShowExportExcel =
        (selectedYear !== "all" || selectedCourse !== "") &&
        filteredAssignments.length > 0;

    // ============================================================================
    // 📌 ផ្នែកទី៦៖ ការបង្ហាញផ្ទៃមុខកម្មវិធី (JSX UI Rendering)
    // ============================================================================
    return (
        <div className="asg-page-bg p-4 sm:p-6 max-w-7xl mx-auto bg-gray-50 min-h-screen space-y-6 pb-28 lg:pb-10">
            {/* 1. HEADER BANNER */}
            <div className="relative overflow-hidden rounded-[1.5rem] bg-gradient-to-r from-blue-950 via-blue-900 to-indigo-950 text-white p-6 sm:p-8 shadow-xl border border-blue-900">
                <div className="hidden md:block absolute top-0 right-0 w-64 h-64 bg-yellow-500/5 rounded-full blur-3xl pointer-events-none"></div>
                <div className="hidden md:block absolute -bottom-10 -left-10 w-48 h-48 bg-blue-500/10 rounded-full blur-2xl pointer-events-none"></div>

                <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
                    <div className="space-y-3">
                        <h1 className="text-2xl sm:text-[28px] lg:text-3xl font-extrabold tracking-tight flex items-center gap-3">
                            <div className="p-3 bg-white/10 md:backdrop-blur-md rounded-xl border border-white/20 shrink-0">
                                <ClipboardDocumentListIcon className="w-7 h-7 sm:w-8 sm:h-8 text-yellow-400" />
                            </div>
                            <span>
                                {t(
                                    "គ្រប់គ្រងកិច្ចការ និងលំហាត់",
                                    "Manage Assignments & Homework",
                                )}
                            </span>
                        </h1>
                        <p className="text-blue-200/80 text-xs sm:text-sm max-w-xl font-medium leading-relaxed">
                            {selectedYear === "all"
                                ? t(
                                      "សូមចុចជ្រើសរើសកាតឆ្នាំសិក្សា (ឆ្នាំទី១-ទី៤) ខាងក្រោម ដើម្បីមើលមុខវិជ្ជា បង្កើតកិច្ចការថ្មី និងដាក់ពិន្ទុសិស្ស។",
                                      "Please select an academic year card (Year 1–4) below to filter courses, create assignments, and grade submissions.",
                                  )
                                : t(
                                      "បង្កើត និងគ្រប់គ្រងកិច្ចការផ្ទះ ឬគម្រោងសម្រាប់សិស្សតាមមុខវិជ្ជា និងវេនសិក្សា រួមទាំងការភ្ជាប់ឯកសារ និងដាក់ពិន្ទុ។",
                                      "Create and manage homework or projects for students by course and study shift, including file attachments and grading.",
                                  )}
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                        {canShowExportExcel && (
                            <button
                                type="button"
                                onClick={handleExportAssignmentsExcel}
                                className="inline-flex items-center justify-center px-5 py-3 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-xl shadow-lg transition-all hover:-translate-y-0.5 cursor-pointer animate-fadeIn"
                            >
                                <DocumentIcon className="h-5 w-5 mr-2" />
                                {t("នាំចេញ Excel", "Export Excel")}
                            </button>
                        )}

                        {selectedYear !== "all" && (
                            <button
                                type="button"
                                onClick={openAddModal}
                                className="inline-flex items-center justify-center px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold rounded-xl shadow-lg transition-all hover:-translate-y-0.5 cursor-pointer shrink-0 animate-fadeIn"
                            >
                                <PlusIcon className="h-5 w-5 mr-2 stroke-[2.5]" />
                                {t("បន្ថែមកិច្ចការថ្មី", "Add New Assignment")}
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* 2. INTERACTIVE YEAR CARDS */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5 sm:gap-4">
                {yearCardsConfig.map((card) => {
                    const isSelected = selectedYear === card.key;
                    return (
                        <button
                            key={card.key}
                            type="button"
                            onClick={() => handleSelectYearCard(card.key)}
                            className={`relative text-left rounded-2xl p-4 sm:p-5 border transition-all duration-200 cursor-pointer flex flex-col justify-between overflow-hidden group ${
                                isSelected
                                    ? `bg-gradient-to-br ${card.activeGradient} shadow-lg -translate-y-0.5`
                                    : "asg-year-card bg-white hover:bg-gray-50/80 border-gray-200/80 text-gray-800 shadow-xs hover:-translate-y-0.5"
                            } ${card.key === "all" ? "col-span-2 sm:col-span-1" : ""}`}
                        >
                            <div className="flex items-start justify-between gap-2 w-full">
                                <div
                                    className={`p-2.5 rounded-xl border transition-colors ${
                                        isSelected
                                            ? `${card.iconBgActive} border-white/20`
                                            : card.iconBgInactive
                                    }`}
                                >
                                    {card.key === "all" ? (
                                        <ClipboardDocumentListIcon className="h-5 w-5" />
                                    ) : (
                                        <AcademicCapIcon className="h-5 w-5" />
                                    )}
                                </div>

                                <div className="text-right">
                                    <span
                                        className={`text-2xl sm:text-[26px] font-black leading-none tracking-tight ${
                                            isSelected
                                                ? "text-white"
                                                : "asg-text-primary text-gray-900"
                                        }`}
                                    >
                                        {card.count}
                                    </span>
                                    <span
                                        className={`block text-[10px] font-bold mt-0.5 ${
                                            isSelected
                                                ? "text-white/80"
                                                : "asg-text-secondary text-gray-400"
                                        }`}
                                    >
                                        {t("កិច្ចការ", "assignments")}
                                    </span>
                                </div>
                            </div>

                            <div className="mt-4 pt-2 border-t border-current/10 flex items-center justify-between gap-1">
                                <div>
                                    <h3
                                        className={`text-xs sm:text-sm font-extrabold leading-snug ${
                                            isSelected
                                                ? "text-white"
                                                : "asg-text-primary text-gray-800"
                                        }`}
                                    >
                                        {t(card.titleKm, card.titleEn)}
                                    </h3>
                                    <p
                                        className={`text-[10px] font-medium mt-0.5 ${
                                            isSelected
                                                ? "text-white/75"
                                                : "asg-text-secondary text-gray-400"
                                        }`}
                                    >
                                        {t(card.subtitleKm, card.subtitleEn)}
                                    </p>
                                </div>

                                {isSelected && (
                                    <CheckBadgeIcon className="h-5 w-5 text-white shrink-0 animate-fadeIn" />
                                )}
                            </div>
                        </button>
                    );
                })}
            </div>

            {/* 3. SEARCH, COURSE FILTER & STUDY SHIFT TABS */}
            <div className="asg-surface-card bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex flex-col xl:flex-row gap-4 items-center justify-between">
                <div className="flex flex-col sm:flex-row items-center gap-3 w-full xl:w-auto flex-1">
                    <div className="relative w-full sm:max-w-xs lg:max-w-sm flex-1">
                        <MagnifyingGlassIcon className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
                        <input
                            type="text"
                            placeholder={t(
                                "ស្វែងរកកិច្ចការ ឬមុខវិជ្ជា...",
                                "Search assignments or courses...",
                            )}
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="asg-input w-full pl-11 pr-9 py-2.5 border border-gray-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 bg-gray-50/50 hover:bg-gray-50 focus:bg-white font-medium text-gray-800 transition-all shadow-2xs"
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={() => setSearchTerm("")}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-blue-600 p-1 rounded-lg cursor-pointer"
                            >
                                <XMarkIcon className="h-4 w-4" />
                            </button>
                        )}
                    </div>

                    {selectedYear !== "all" &&
                        visibleCoursesForSelectedYear.length > 0 && (
                            <div className="relative w-full sm:w-64 lg:w-72 shrink-0 animate-fadeIn">
                                <BookOpenIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
                                <select
                                    value={selectedCourse}
                                    onChange={handleCourseChange}
                                    className="asg-input w-full pl-10 pr-9 py-2.5 border border-gray-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white font-medium text-gray-700 appearance-none cursor-pointer shadow-2xs transition-all"
                                >
                                    <option value="">
                                        {t(
                                            "គ្រប់មុខវិជ្ជាទាំងអស់",
                                            "All Courses",
                                        )}
                                    </option>
                                    {visibleCoursesForSelectedYear.map(
                                        (course) => (
                                            <option
                                                key={course.id}
                                                value={course.id}
                                            >
                                                {course.course_code
                                                    ? `${course.course_code} - `
                                                    : ""}
                                                {course.course_name}
                                            </option>
                                        ),
                                    )}
                                </select>
                                <ChevronDownIcon className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
                            </div>
                        )}
                </div>

                <div className="asg-shift-tabs flex flex-wrap items-center gap-1.5 bg-gray-100/80 p-1.5 rounded-xl border border-gray-200/60 w-full xl:w-auto justify-center sm:justify-start shrink-0">
                    <button
                        type="button"
                        onClick={() => handleSelectShiftTab("all")}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                            !isSpecificShiftSelected
                                ? "bg-blue-600 text-white shadow-xs"
                                : "asg-shift-btn text-gray-600 hover:text-gray-900 hover:bg-white/60"
                        }`}
                    >
                        <Squares2X2Icon className="h-4 w-4" />
                        <span>{t("គ្រប់វេនសិក្សា", "All Shifts")}</span>
                        <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                                !isSpecificShiftSelected
                                    ? "bg-white/20 text-white"
                                    : "asg-shift-count bg-gray-200/80 text-gray-700"
                            }`}
                        >
                            {shiftCounts.all}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => handleSelectShiftTab("Monday-Friday")}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                            selectedShift === "Monday-Friday"
                                ? "bg-indigo-600 text-white shadow-xs"
                                : "asg-shift-btn text-gray-600 hover:text-gray-900 hover:bg-white/60"
                        }`}
                    >
                        <CalendarDaysIcon className="h-4 w-4" />
                        <span>{t("ចន្ទ-សុក្រ", "Mon-Fri")}</span>
                        <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                                selectedShift === "Monday-Friday"
                                    ? "bg-white/20 text-white"
                                    : "asg-shift-count bg-indigo-50 text-indigo-700"
                            }`}
                        >
                            {shiftCounts["Monday-Friday"]}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => handleSelectShiftTab("Saturday-Sunday")}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                            selectedShift === "Saturday-Sunday"
                                ? "bg-amber-500 text-white shadow-xs"
                                : "asg-shift-btn text-gray-600 hover:text-gray-900 hover:bg-white/60"
                        }`}
                    >
                        <CalendarDaysIcon className="h-4 w-4" />
                        <span>{t("សៅរ៍-អាទិត្យ", "Sat-Sun")}</span>
                        <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                                selectedShift === "Saturday-Sunday"
                                    ? "bg-white/20 text-white"
                                    : "asg-shift-count bg-amber-50 text-amber-700"
                            }`}
                        >
                            {shiftCounts["Saturday-Sunday"]}
                        </span>
                    </button>
                </div>
            </div>

            {/* 4. MAIN TABLE CONTENT */}
            <div className="asg-surface-card bg-white rounded-[1.5rem] border border-gray-200 shadow-sm overflow-hidden">
                <div className="asg-table-bar px-6 py-5 border-b border-gray-100 bg-white flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="asg-text-primary text-lg sm:text-xl font-extrabold text-gray-900">
                            {activeCourseObj
                                ? `${t("បញ្ជីកិច្ចការ", "Assignments List")} - ${activeCourseObj.course_name}`
                                : t(
                                      "បញ្ជីកិច្ចការទាំងអស់",
                                      "All Assignments List",
                                  )}
                        </h2>

                        <span className="asg-pill-blue px-3 py-1 bg-blue-50 text-blue-700 text-xs font-extrabold rounded-lg border border-blue-100">
                            {filteredAssignments.length}{" "}
                            {t("កិច្ចការ", "Assignments")}
                        </span>
                    </div>

                    <div className="flex items-center gap-2">
                        {isSpecificShiftSelected && (
                            <button
                                type="button"
                                onClick={() => handleSelectShiftTab("all")}
                                className="asg-pill-indigo text-xs font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg transition-all cursor-pointer"
                            >
                                {t("បង្ហាញគ្រប់វេនវិញ", "Show All Shifts")}
                            </button>
                        )}

                        {(selectedYear !== "all" ||
                            selectedCourse !== "" ||
                            searchTerm !== "") && (
                            <button
                                type="button"
                                onClick={() => {
                                    setSelectedYear("all");
                                    setSelectedCourse("");
                                    setSelectedShift("all");
                                    setSearchTerm("");
                                    try {
                                        sessionStorage.removeItem(
                                            getSelectedYearKey(
                                                currentTeacherId,
                                            ),
                                        );
                                        sessionStorage.removeItem(
                                            getSelectedCourseKey(
                                                currentTeacherId,
                                            ),
                                        );
                                        sessionStorage.removeItem(
                                            getSelectedShiftKey(
                                                currentTeacherId,
                                            ),
                                        );
                                    } catch {}
                                }}
                                className="asg-pill-blue text-xs font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-3.5 py-2 rounded-xl transition-all cursor-pointer shrink-0"
                            >
                                {t("សម្អាតតម្រងស្វែងរក", "Reset Filters")}
                            </button>
                        )}
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="min-w-full border-collapse">
                        <thead className="asg-table-head bg-gray-50 border-b border-gray-100">
                            <tr>
                                <th className="px-4 py-4 text-center text-[11px] font-bold text-gray-500 uppercase tracking-wider w-14">
                                    {t("ល.រ", "No")}
                                </th>
                                <th className="px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                                    {t("កិច្ចការ", "Assignment")}
                                </th>
                                <th className="px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                                    {t("មុខវិជ្ជា", "Course")}
                                </th>
                                <th className="px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                                    {t("ថ្ងៃកំណត់", "Due Date")}
                                </th>
                                <th className="px-6 py-4 text-center text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                                    {t("ពិន្ទុសរុប", "Total Score")}
                                </th>
                                <th className="px-6 py-4 text-center text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                                    {t("ការដាក់កិច្ចការ", "Submissions")}
                                </th>
                                <th className="px-6 py-4 text-center text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                                    {t("សកម្មភាព", "Actions")}
                                </th>
                            </tr>
                        </thead>
                        <tbody className="asg-table-body bg-white">
                            {filteredAssignments.length === 0 ? (
                                <tr>
                                    <td
                                        colSpan="7"
                                        className="px-6 py-16 text-center text-gray-500"
                                    >
                                        <div className="flex flex-col items-center">
                                            <ClipboardDocumentListIcon className="h-16 w-16 text-gray-300 mb-3" />
                                            <p className="asg-text-primary font-extrabold text-gray-800 text-base">
                                                {searchTerm ||
                                                selectedCourse ||
                                                selectedYear !== "all" ||
                                                isSpecificShiftSelected
                                                    ? t(
                                                          "មិនឃើញមានកិច្ចការតាមការស្វែងរកនេះទេ",
                                                          "No matching assignments found",
                                                      )
                                                    : t(
                                                          "មិនទាន់មានកិច្ចការនៅឡើយទេ",
                                                          "No assignments available yet",
                                                      )}
                                            </p>
                                            <p className="asg-text-secondary text-sm text-gray-500 mt-1">
                                                {selectedYear === "all"
                                                    ? t(
                                                          "សូមចុចជ្រើសរើសកាតឆ្នាំសិក្សាខាងលើ ដើម្បីបន្ថែមកិច្ចការថ្មី",
                                                          "Select an academic year card above to add new assignments",
                                                      )
                                                    : t(
                                                          "ចុចប៊ូតុង «បន្ថែមកិច្ចការថ្មី» ខាងលើដើម្បីចាប់ផ្តើម។",
                                                          'Click "Add New Assignment" above to start.',
                                                      )}
                                            </p>
                                        </div>
                                    </td>
                                </tr>
                            ) : (
                                filteredAssignments.map((assignment, index) => {
                                    const submissionsCount =
                                        assignment.submissions_count || 0;
                                    const dueTimeMs = toComparableTimeMs(
                                        assignment.due_date,
                                    );
                                    const isOverdue =
                                        !isNaN(dueTimeMs) &&
                                        dueTimeMs < Date.now();
                                    const matchedCourse = enrichedCourses.find(
                                        (c) =>
                                            String(c.id) ===
                                            String(assignment.course_id),
                                    );
                                    const courseShifts =
                                        matchedCourse?.shiftsList || [
                                            "Monday-Friday",
                                        ];
                                    const attachedFileName =
                                        assignment.original_filename ||
                                        (assignment.file_path
                                            ? String(assignment.file_path)
                                                  .split("/")
                                                  .pop()
                                            : "");

                                    return (
                                        <tr
                                            key={assignment.id}
                                            className="asg-table-row hover:bg-blue-50/30 transition-colors"
                                        >
                                            <td className="asg-text-secondary px-4 py-4 whitespace-nowrap text-center text-sm font-bold text-gray-500">
                                                {index + 1}
                                            </td>
                                            <td className="px-6 py-4">
                                                <div className="asg-text-primary text-sm font-extrabold text-gray-900">
                                                    {assignment.title}
                                                </div>
                                                {assignment.description && (
                                                    <div className="asg-text-secondary text-xs text-gray-500 line-clamp-1 mt-1 font-medium max-w-xs">
                                                        {assignment.description}
                                                    </div>
                                                )}
                                                {assignment.file_path && (
                                                    <button
                                                      type="button"
                                                      onClick={() => handlePreviewAssignmentFile(assignment)}
                                                      className="asg-pill-blue mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 transition max-w-[240px] cursor-pointer"
                                                      title={t('ចុចដើម្បីមើលឯកសារ', 'Click to preview file')}
                                                    >
                                                      <PaperClipIcon className="h-3.5 w-3.5 shrink-0" />
                                                      <span className="truncate">
                                                        {attachedFileName || t('ឯកសារភ្ជាប់', 'Attachment')}
                                                      </span>
                                                    </button>
                                                  )}
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                <div className="asg-text-primary text-sm text-gray-800 font-extrabold">
                                                    {assignment.course
                                                        ?.course_name ||
                                                        matchedCourse?.course_name ||
                                                        t(
                                                            "គ្មានមុខវិជ្ជា",
                                                            "No course",
                                                        )}
                                                </div>
                                                {!isSpecificShiftSelected && (
                                                    <div className="flex flex-wrap gap-1 mt-1">
                                                        {courseShifts.map(
                                                            (shKey) => {
                                                                const isWknd =
                                                                    shKey ===
                                                                    "Saturday-Sunday";
                                                                return (
                                                                    <span
                                                                        key={
                                                                            shKey
                                                                        }
                                                                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                                                                            isWknd
                                                                                ? "asg-pill-amber bg-amber-50 text-amber-700 border-amber-200"
                                                                                : "asg-pill-indigo bg-indigo-50 text-indigo-700 border-indigo-100"
                                                                        }`}
                                                                    >
                                                                        {getStudyShiftLabel(
                                                                            shKey,
                                                                        )}
                                                                    </span>
                                                                );
                                                            },
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-sm">
                                                <div
                                                    className={`flex items-center gap-1.5 font-bold ${
                                                        isOverdue
                                                            ? "text-rose-600 dark:text-rose-400"
                                                            : "asg-text-primary text-gray-700"
                                                    }`}
                                                >
                                                    <CalendarIcon className="h-4 w-4 shrink-0" />
                                                    {formatDate(
                                                        assignment.due_date,
                                                    )}
                                                </div>
                                                {isOverdue && (
                                                    <span className="asg-pill-rose inline-block mt-1 px-2 py-0.5 rounded text-rose-700 bg-rose-50 border border-rose-100 text-[10px] font-extrabold uppercase">
                                                        {t(
                                                            "ហួសកំណត់",
                                                            "Overdue",
                                                        )}
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-center text-sm font-extrabold text-indigo-600 dark:text-indigo-400">
                                                {formatCleanScore(
                                                    assignment.total_score,
                                                )}{" "}
                                                {t("ពិន្ទុ", "pts")}
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-center">
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        openSubmissionsModal(
                                                            assignment,
                                                        )
                                                    }
                                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all shadow-2xs border cursor-pointer ${
                                                        submissionsCount > 0
                                                            ? "asg-pill-emerald bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                                            : "asg-code-pill bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100"
                                                    }`}
                                                    title={t(
                                                        "មើលការដាក់កិច្ចការ",
                                                        "View Submissions",
                                                    )}
                                                >
                                                    <EyeIcon className="h-4 w-4" />
                                                    {submissionsCount}{" "}
                                                    {t("នាក់", "subs")}
                                                </button>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-center">
                                                <div className="flex items-center justify-center space-x-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            openEditModal(
                                                                assignment,
                                                            )
                                                        }
                                                        className="asg-action-edit p-2 text-indigo-600 hover:text-indigo-900 hover:bg-indigo-50 border border-transparent hover:border-indigo-100 rounded-xl transition-all cursor-pointer"
                                                        title={t(
                                                            "កែប្រែ",
                                                            "Edit",
                                                        )}
                                                    >
                                                        <PencilSquareIcon className="h-5 w-5" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            handleDeleteClick(
                                                                assignment,
                                                            )
                                                        }
                                                        className="asg-action-delete p-2 text-rose-600 hover:text-rose-900 hover:bg-rose-50 border border-transparent hover:border-rose-100 rounded-xl transition-all cursor-pointer"
                                                        title={t(
                                                            "លុប",
                                                            "Delete",
                                                        )}
                                                    >
                                                        <TrashIcon className="h-5 w-5" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* ================================================================== */}
            {/* MODAL - 1: View & Grade Student Submissions                        */}
            {/* ================================================================== */}
            {showSubmissionsModal &&
                viewingAssignment &&
                (() => {
                    const cleanMaxScore = formatCleanScore(
                        viewingAssignment.total_score,
                    );
                    const modalCourseName =
                        viewingAssignment.course?.course_name ||
                        enrichedCourses.find(
                            (c) =>
                                String(c.id) ===
                                String(viewingAssignment.course_id),
                        )?.course_name ||
                        "—";
                    const dueTimeMs = toComparableTimeMs(
                        viewingAssignment.due_date,
                    );
                    const isModalSpecificShift =
                        submissionShiftFilter !== "all" &&
                        submissionShiftFilter !== "";

                    const filteredModalSubmissions = submissions.filter(
                        (sub) => {
                            const search = submissionSearch
                                .toLowerCase()
                                .trim();
                            const sName = getStudentDisplayName(
                                sub.student,
                            ).toLowerCase();
                            const sEmail = (
                                sub.student?.email || ""
                            ).toLowerCase();
                            const nameMatch =
                                !search ||
                                sName.includes(search) ||
                                sEmail.includes(search);

                            const subShift = resolveSubmissionStudentShift(sub);
                            if (
                                isModalSpecificShift &&
                                subShift !== submissionShiftFilter
                            )
                                return false;

                            if (statusFilter === "graded")
                                return (
                                    nameMatch &&
                                    sub.score !== null &&
                                    sub.score !== undefined
                                );
                            if (statusFilter === "ungraded")
                                return (
                                    nameMatch &&
                                    (sub.score === null ||
                                        sub.score === undefined)
                                );
                            return nameMatch;
                        },
                    );

                    return (
                        <div className="fixed inset-0 m-0 z-50 flex items-center justify-center bg-slate-950/65 md:backdrop-blur-md p-4">
                            <div className="asg-modal-card bg-white rounded-[1.5rem] shadow-2xl w-full max-w-5xl flex flex-col max-h-[90vh] overflow-hidden border border-gray-200 dark:border-slate-700/80 animate-fadeIn">
                                <div className="asg-modal-bar px-6 py-5 sm:px-7 border-b border-gray-100 flex justify-between items-start bg-gray-50/50 shrink-0 gap-4">
                                    <div className="flex items-start sm:items-center gap-4">
                                        <span className="asg-pill-emerald bg-emerald-100 text-emerald-600 p-3 rounded-2xl border border-emerald-200 shrink-0 shadow-2xs">
                                            <DocumentCheckIcon className="h-6 w-6" />
                                        </span>
                                        <div>
                                            <h2 className="asg-text-primary text-lg sm:text-xl font-extrabold text-gray-900 leading-snug">
                                                {t(
                                                    "បញ្ជីសិស្សដាក់កិច្ចការ៖",
                                                    "Submissions:",
                                                )}{" "}
                                                {viewingAssignment.title}
                                            </h2>
                                            <div className="text-xs font-bold text-gray-500 mt-2 flex flex-wrap gap-2 items-center">
                                                <span className="asg-code-pill inline-flex items-center gap-1.5 bg-white border border-gray-200 px-3 py-1 rounded-lg">
                                                    <BookOpenIcon className="h-3.5 w-3.5 text-blue-500" />
                                                    <span>
                                                        {t(
                                                            "មុខវិជ្ជា៖",
                                                            "Course:",
                                                        )}
                                                    </span>
                                                    <strong className="asg-text-primary text-gray-800">
                                                        {modalCourseName}
                                                    </strong>
                                                </span>

                                                <span className="asg-code-pill inline-flex items-center gap-1.5 bg-white border border-gray-200 px-3 py-1 rounded-lg">
                                                    <CalendarIcon className="h-3.5 w-3.5 text-amber-500" />
                                                    <span>
                                                        {t(
                                                            "ថ្ងៃកំណត់៖",
                                                            "Due:",
                                                        )}
                                                    </span>
                                                    <strong className="asg-text-primary text-gray-800">
                                                        {formatDate(
                                                            viewingAssignment.due_date,
                                                        )}
                                                    </strong>
                                                </span>

                                                <span className="asg-pill-indigo inline-flex items-center gap-1 bg-indigo-50 border border-indigo-200 text-indigo-700 px-3 py-1 rounded-lg">
                                                    <span>
                                                        {t(
                                                            "ពិន្ទុសរុប៖",
                                                            "Total Score:",
                                                        )}
                                                    </span>
                                                    <strong>
                                                        {cleanMaxScore}{" "}
                                                        {t("ពិន្ទុ", "pts")}
                                                    </strong>
                                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                        {submissions.length > 0 && (
                                            <button
                                                type="button"
                                                onClick={
                                                    handleExportSubmissionsExcel
                                                }
                                                className="inline-flex items-center px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-sm transition-all cursor-pointer"
                                            >
                                                <DocumentIcon className="h-4 w-4 mr-1.5" />
                                                {t(
                                                    "នាំចេញ Excel",
                                                    "Export Excel",
                                                )}
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setShowSubmissionsModal(false)
                                            }
                                            className="asg-close-btn p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-200 rounded-xl transition-all bg-white border border-gray-200 cursor-pointer"
                                        >
                                            <XMarkIcon className="h-5 w-5" />
                                        </button>
                                    </div>
                                </div>

                                <div className="p-6 sm:p-7 overflow-y-auto flex-1 space-y-5">
                                    <div className="flex flex-col lg:flex-row gap-3 justify-between items-center">
                                        <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full lg:w-auto flex-1">
                                            <div className="relative w-full sm:w-72">
                                                <MagnifyingGlassIcon className="h-5 w-5 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                                                <input
                                                    type="text"
                                                    placeholder={t(
                                                        "ស្វែងរកឈ្មោះ ឬអ៊ីមែលសិស្ស...",
                                                        "Search student name or email...",
                                                    )}
                                                    value={submissionSearch}
                                                    onChange={(e) =>
                                                        setSubmissionSearch(
                                                            e.target.value,
                                                        )
                                                    }
                                                    className="asg-input w-full pl-10 pr-9 py-2.5 text-xs sm:text-sm font-medium border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-gray-50/70 focus:bg-white transition-all"
                                                />
                                                {submissionSearch && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setSubmissionSearch(
                                                                "",
                                                            )
                                                        }
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                                                    >
                                                        <XMarkIcon className="h-4 w-4" />
                                                    </button>
                                                )}
                                            </div>

                                            <select
                                                value={submissionShiftFilter}
                                                onChange={(e) =>
                                                    setSubmissionShiftFilter(
                                                        e.target.value,
                                                    )
                                                }
                                                className="asg-input w-full sm:w-44 px-3 py-2.5 text-xs font-medium border border-gray-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                                            >
                                                <option value="all">
                                                    {t(
                                                        "គ្រប់វេនសិក្សា",
                                                        "All Shifts",
                                                    )}
                                                </option>
                                                <option value="Monday-Friday">
                                                    {t(
                                                        "វេន ចន្ទ-សុក្រ",
                                                        "Mon-Fri Shift",
                                                    )}
                                                </option>
                                                <option value="Saturday-Sunday">
                                                    {t(
                                                        "វេន សៅរ៍-អាទិត្យ",
                                                        "Sat-Sun Shift",
                                                    )}
                                                </option>
                                            </select>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-end">
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setStatusFilter("all")
                                                }
                                                className={`px-3.5 py-2 text-xs rounded-xl font-extrabold transition-all cursor-pointer ${
                                                    statusFilter === "all"
                                                        ? "bg-emerald-600 text-white shadow-sm"
                                                        : "asg-code-pill bg-gray-50 text-gray-600 border border-gray-200 hover:bg-gray-100"
                                                }`}
                                            >
                                                {t("ទាំងអស់", "All")} (
                                                {submissions.length})
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setStatusFilter("graded")
                                                }
                                                className={`px-3.5 py-2 text-xs rounded-xl font-extrabold transition-all cursor-pointer ${
                                                    statusFilter === "graded"
                                                        ? "bg-emerald-600 text-white shadow-sm"
                                                        : "asg-code-pill bg-gray-50 text-gray-600 border border-gray-200 hover:bg-gray-100"
                                                }`}
                                            >
                                                {t("ដាក់ពិន្ទុរួច", "Graded")} (
                                                {
                                                    submissions.filter(
                                                        (s) =>
                                                            s.score !== null &&
                                                            s.score !==
                                                                undefined,
                                                    ).length
                                                }
                                                )
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setStatusFilter("ungraded")
                                                }
                                                className={`px-3.5 py-2 text-xs rounded-xl font-extrabold transition-all cursor-pointer ${
                                                    statusFilter === "ungraded"
                                                        ? "bg-emerald-600 text-white shadow-sm"
                                                        : "asg-code-pill bg-gray-50 text-gray-600 border border-gray-200 hover:bg-gray-100"
                                                }`}
                                            >
                                                {t("មិនទាន់កែ", "Ungraded")} (
                                                {
                                                    submissions.filter(
                                                        (s) =>
                                                            s.score === null ||
                                                            s.score ===
                                                                undefined,
                                                    ).length
                                                }
                                                )
                                            </button>
                                        </div>
                                    </div>

                                    {submissions.length === 0 ? (
                                        <div className="py-14 px-6 text-center flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-200 dark:border-slate-700/80 bg-gray-50/40 dark:bg-slate-900/35">
                                            <div className="w-14 h-14 rounded-2xl bg-gray-100 dark:bg-slate-800/90 border border-gray-200 dark:border-slate-700 flex items-center justify-center mb-3.5 text-gray-400 dark:text-slate-400">
                                                <DocumentCheckIcon className="h-7 w-7" />
                                            </div>
                                            <p className="asg-text-primary font-extrabold text-gray-700 text-sm sm:text-base">
                                                {t(
                                                    "មិនទាន់មានសិស្សដាក់កិច្ចការនេះនៅឡើយទេ",
                                                    "No students have submitted this assignment yet",
                                                )}
                                            </p>
                                        </div>
                                    ) : filteredModalSubmissions.length ===
                                      0 ? (
                                        <div className="py-12 px-6 text-center flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-200 dark:border-slate-700/80 bg-gray-50/40 dark:bg-slate-900/35">
                                            <MagnifyingGlassIcon className="h-10 w-10 text-gray-300 dark:text-slate-500 mb-2.5" />
                                            <p className="asg-text-primary font-bold text-gray-700 text-sm">
                                                {t(
                                                    "រកមិនឃើញទិន្នន័យសិស្សតាមការច្រោះនេះទេ",
                                                    "No matching student submissions found",
                                                )}
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="asg-surface-card border border-gray-200 rounded-2xl overflow-hidden shadow-2xs">
                                            <div className="overflow-x-auto">
                                                <table className="min-w-full border-collapse">
                                                    <thead className="asg-table-head bg-gray-50 border-b border-gray-100">
                                                        <tr>
                                                            <th className="px-4 py-3.5 text-left text-[11px] font-bold text-gray-500 uppercase">
                                                                {t(
                                                                    "សិស្ស",
                                                                    "Student",
                                                                )}
                                                            </th>
                                                            <th className="px-4 py-3.5 text-left text-[11px] font-bold text-gray-500 uppercase">
                                                                {t(
                                                                    "ស្ថានភាពដាក់",
                                                                    "Status",
                                                                )}
                                                            </th>
                                                            <th className="px-4 py-3.5 text-center text-[11px] font-bold text-gray-500 uppercase">
                                                                {t(
                                                                    "ឯកសារ",
                                                                    "File",
                                                                )}
                                                            </th>
                                                            <th className="px-4 py-3.5 text-center text-[11px] font-bold text-gray-500 uppercase">
                                                                {t(
                                                                    "ពិន្ទុ",
                                                                    "Score",
                                                                )}
                                                            </th>
                                                            <th className="px-4 py-3.5 text-left text-[11px] font-bold text-gray-500 uppercase">
                                                                {t(
                                                                    "មតិយោបល់",
                                                                    "Feedback",
                                                                )}
                                                            </th>
                                                            <th className="px-4 py-3.5 text-center text-[11px] font-bold text-gray-500 uppercase">
                                                                {t(
                                                                    "សកម្មភាព",
                                                                    "Action",
                                                                )}
                                                            </th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="asg-table-body bg-white">
                                                        {filteredModalSubmissions.map(
                                                            (sub, subIdx) => {
                                                                const subTimeMs =
                                                                    toComparableTimeMs(
                                                                        sub.submitted_at,
                                                                    );
                                                                const isLate =
                                                                    !isNaN(
                                                                        dueTimeMs,
                                                                    ) &&
                                                                    !isNaN(
                                                                        subTimeMs,
                                                                    ) &&
                                                                    subTimeMs >
                                                                        dueTimeMs;
                                                                const grade =
                                                                    gradingData[
                                                                        sub.id
                                                                    ] || {
                                                                        score:
                                                                            sub.score ??
                                                                            "",
                                                                        feedback:
                                                                            sub.feedback ||
                                                                            "",
                                                                        isSaving: false,
                                                                    };
                                                                const displayName =
                                                                    getStudentDisplayName(
                                                                        sub.student,
                                                                    );
                                                                const rawAvatar =
                                                                    resolveSubmissionStudentAvatar(
                                                                        sub,
                                                                    );
                                                                const avatarUrl =
                                                                    getProfileImageUrl(
                                                                        rawAvatar,
                                                                    );
                                                                const avatarKey = `sub_${sub.id || subIdx}`;
                                                                const hasAvatar =
                                                                    Boolean(
                                                                        avatarUrl &&
                                                                        !failedAvatars[
                                                                            avatarKey
                                                                        ],
                                                                    );
                                                                const stdGender =
                                                                    sub.student
                                                                        ?.gender ||
                                                                    "";
                                                                const isFemale =
                                                                    isFemaleGender(
                                                                        stdGender,
                                                                    );
                                                                const stdShift =
                                                                    resolveSubmissionStudentShift(
                                                                        sub,
                                                                    );
                                                                const isWeekend =
                                                                    stdShift ===
                                                                    "Saturday-Sunday";

                                                                return (
                                                                    <tr
                                                                        key={
                                                                            sub.id
                                                                        }
                                                                        className="asg-table-row hover:bg-emerald-50/30 transition-colors"
                                                                    >
                                                                        <td className="px-4 py-3.5 whitespace-nowrap">
                                                                            <div className="flex items-center gap-3">
                                                                                <div className="w-9 h-9 rounded-full bg-indigo-500 text-white flex items-center justify-center font-extrabold text-xs shrink-0 overflow-hidden shadow-xs">
                                                                                    {hasAvatar ? (
                                                                                        <img
                                                                                            src={
                                                                                                avatarUrl
                                                                                            }
                                                                                            alt={
                                                                                                displayName
                                                                                            }
                                                                                            className="h-full w-full object-cover rounded-full"
                                                                                            onError={() =>
                                                                                                setFailedAvatars(
                                                                                                    (
                                                                                                        prev,
                                                                                                    ) => ({
                                                                                                        ...prev,
                                                                                                        [avatarKey]: true,
                                                                                                    }),
                                                                                                )
                                                                                            }
                                                                                        />
                                                                                    ) : displayName !==
                                                                                      "Unknown" ? (
                                                                                        <span>
                                                                                            {displayName
                                                                                                .charAt(
                                                                                                    0,
                                                                                                )
                                                                                                .toUpperCase()}
                                                                                        </span>
                                                                                    ) : (
                                                                                        <UserCircleIcon className="h-5 w-5" />
                                                                                    )}
                                                                                </div>
                                                                                <div>
                                                                                    <div className="asg-text-primary text-sm font-extrabold text-gray-900">
                                                                                        {
                                                                                            displayName
                                                                                        }
                                                                                    </div>
                                                                                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                                                                        {stdGender && (
                                                                                            <span
                                                                                                className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold border ${
                                                                                                    isFemale
                                                                                                        ? "asg-pill-rose bg-rose-50 text-rose-600 border-rose-200"
                                                                                                        : "asg-pill-blue bg-blue-50 text-blue-600 border-blue-200"
                                                                                                }`}
                                                                                            >
                                                                                                {getGenderLabel(
                                                                                                    stdGender,
                                                                                                )}
                                                                                            </span>
                                                                                        )}
                                                                                        {!isModalSpecificShift && (
                                                                                            <span
                                                                                                className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold border ${
                                                                                                    isWeekend
                                                                                                        ? "asg-pill-amber bg-amber-50 text-amber-700 border-amber-200"
                                                                                                        : "asg-pill-indigo bg-indigo-50 text-indigo-700 border-indigo-100"
                                                                                                }`}
                                                                                            >
                                                                                                {getStudyShiftLabel(
                                                                                                    stdShift,
                                                                                                )}
                                                                                            </span>
                                                                                        )}
                                                                                        <span className="asg-text-secondary text-[11px] text-gray-500 font-medium">
                                                                                            {
                                                                                                sub
                                                                                                    .student
                                                                                                    ?.email
                                                                                            }
                                                                                        </span>
                                                                                    </div>
                                                                                </div>
                                                                            </div>
                                                                        </td>
                                                                        <td className="px-4 py-3.5 whitespace-nowrap">
                                                                            <div className="asg-text-secondary text-xs font-bold text-gray-700 mb-1">
                                                                                {formatDate(
                                                                                    sub.submitted_at,
                                                                                )}
                                                                            </div>
                                                                            <span
                                                                                className={`px-2 py-0.5 rounded text-[10px] font-extrabold border ${
                                                                                    isLate
                                                                                        ? "asg-pill-amber bg-amber-50 text-amber-700 border-amber-200"
                                                                                        : "asg-pill-emerald bg-emerald-50 text-emerald-700 border-emerald-200"
                                                                                }`}
                                                                            >
                                                                                {isLate
                                                                                    ? t(
                                                                                          "យឺត (Late)",
                                                                                          "Late",
                                                                                      )
                                                                                    : t(
                                                                                          "ទាន់ពេល (On Time)",
                                                                                          "On Time",
                                                                                      )}
                                                                            </span>
                                                                        </td>
                                                                        <td className="px-4 py-3.5 whitespace-nowrap text-center">
                                                                            {sub.file_path ? (
                                                                                <a
                                                                                    href={getFileUrl(
                                                                                        sub,
                                                                                    )}
                                                                                    download={
                                                                                        sub.original_filename ||
                                                                                        true
                                                                                    }
                                                                                    target="_blank"
                                                                                    rel="noopener noreferrer"
                                                                                    className="asg-pill-indigo inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-all cursor-pointer"
                                                                                >
                                                                                    <ArrowDownTrayIcon className="h-3.5 w-3.5" />
                                                                                    {t(
                                                                                        "ទាញយក",
                                                                                        "Download",
                                                                                    )}
                                                                                </a>
                                                                            ) : (
                                                                                <span className="asg-text-secondary text-xs text-gray-400 font-medium italic">
                                                                                    {t(
                                                                                        "គ្មានឯកសារ",
                                                                                        "No File",
                                                                                    )}
                                                                                </span>
                                                                            )}
                                                                        </td>
                                                                        <td className="px-4 py-3.5 whitespace-nowrap text-center">
                                                                            <input
                                                                                type="number"
                                                                                min="0"
                                                                                max={
                                                                                    cleanMaxScore
                                                                                }
                                                                                step="0.5"
                                                                                placeholder="—"
                                                                                value={
                                                                                    grade.score !==
                                                                                    ""
                                                                                        ? formatCleanScore(
                                                                                              grade.score,
                                                                                          )
                                                                                        : ""
                                                                                }
                                                                                onChange={(
                                                                                    e,
                                                                                ) =>
                                                                                    handleGradeChange(
                                                                                        sub.id,
                                                                                        "score",
                                                                                        e
                                                                                            .target
                                                                                            .value,
                                                                                    )
                                                                                }
                                                                                title={`${t("ពិន្ទុអតិបរមា៖", "Max Score:")} ${cleanMaxScore}`}
                                                                                className="asg-input w-20 px-3 py-2 text-sm font-bold border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-gray-50 focus:bg-white transition-colors text-center"
                                                                            />
                                                                        </td>
                                                                        <td className="px-4 py-3.5">
                                                                            <input
                                                                                type="text"
                                                                                placeholder={t(
                                                                                    "មតិយោបល់...",
                                                                                    "Feedback...",
                                                                                )}
                                                                                value={
                                                                                    grade.feedback
                                                                                }
                                                                                onChange={(
                                                                                    e,
                                                                                ) =>
                                                                                    handleGradeChange(
                                                                                        sub.id,
                                                                                        "feedback",
                                                                                        e
                                                                                            .target
                                                                                            .value,
                                                                                    )
                                                                                }
                                                                                className="asg-input w-full min-w-[160px] px-3 py-2 text-sm font-medium border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-gray-50 focus:bg-white transition-colors"
                                                                            />
                                                                        </td>
                                                                        <td className="px-4 py-3.5 whitespace-nowrap text-center">
                                                                            <button
                                                                                type="button"
                                                                                onClick={() =>
                                                                                    handleSaveGrade(
                                                                                        sub.id,
                                                                                    )
                                                                                }
                                                                                disabled={
                                                                                    grade.isSaving
                                                                                }
                                                                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm transition-all disabled:opacity-50 cursor-pointer"
                                                                            >
                                                                                {grade.isSaving ? (
                                                                                    <ArrowPathIcon className="h-3.5 w-3.5 animate-spin" />
                                                                                ) : (
                                                                                    <CheckCircleIcon className="h-3.5 w-3.5" />
                                                                                )}
                                                                                {t(
                                                                                    "រក្សាទុក",
                                                                                    "Save",
                                                                                )}
                                                                            </button>
                                                                        </td>
                                                                    </tr>
                                                                );
                                                            },
                                                        )}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <div className="asg-modal-bar px-6 py-4 sm:px-7 border-t border-gray-100 bg-gray-50/50 flex justify-end shrink-0">
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setShowSubmissionsModal(false)
                                        }
                                        className="asg-close-btn px-6 py-2.5 text-sm font-bold text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-100 transition-all cursor-pointer"
                                    >
                                        {t("បិទផ្ទាំង", "Close")}
                                    </button>
                                </div>
                            </div>
                        </div>
                    );
                })()}

            {/* ================================================================== */}
            {/* MODAL - 2: Add / Edit Assignment (With File Attachment)            */}
            {/* ================================================================== */}
            {showAddModal && (
                <div className="fixed inset-0 m-0 z-50 flex items-center justify-center bg-slate-900/50 md:backdrop-blur-md p-4">
                    <div className="asg-modal-card bg-white rounded-[1.5rem] shadow-2xl w-full max-w-xl flex flex-col max-h-[90vh] overflow-hidden border border-transparent">
                        <div className="asg-modal-bar flex justify-between items-center p-6 sm:p-7 border-b border-gray-100 bg-gray-50/50 shrink-0">
                            <h2 className="asg-text-primary text-xl font-extrabold text-gray-900 flex items-center gap-2.5">
                                <span className="asg-pill-indigo bg-indigo-100 text-indigo-600 p-2.5 rounded-xl border border-indigo-200">
                                    <ClipboardDocumentListIcon className="h-6 w-6" />
                                </span>
                                {editingAssignment
                                    ? t("កែប្រែកិច្ចការ", "Edit Assignment")
                                    : t(
                                          "បន្ថែមកិច្ចការថ្មី",
                                          "Add New Assignment",
                                      )}
                            </h2>
                            <button
                                type="button"
                                onClick={() => {
                                    setShowAddModal(false);
                                    setFormError("");
                                }}
                                className="asg-close-btn p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-200 rounded-xl transition-all bg-white border border-gray-200 cursor-pointer"
                            >
                                <XMarkIcon className="h-5 w-5" />
                            </button>
                        </div>

                        <form
                            id="assignmentForm"
                            onSubmit={handleSubmit}
                            className="flex flex-col flex-1 overflow-hidden"
                        >
                            <div className="p-6 sm:p-7 overflow-y-auto flex-1 space-y-5">
                                {formError && (
                                    <div className="asg-pill-rose p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-rose-600">
                                        <ExclamationTriangleIcon className="h-5 w-5 shrink-0 mt-0.5" />
                                        <p className="text-xs font-bold leading-relaxed">
                                            {formError}
                                        </p>
                                    </div>
                                )}
                                <div>
                                    <label className="asg-label block text-sm font-bold text-gray-700 mb-1.5">
                                        {t(
                                            "ចំណងជើងកិច្ចការ",
                                            "Assignment Title",
                                        )}{" "}
                                        <span className="text-rose-500">*</span>
                                    </label>
                                    <input
                                        type="text"
                                        name="title"
                                        required
                                        value={formData.title}
                                        onChange={handleInputChange}
                                        placeholder={t(
                                            "បញ្ចូលចំណងជើងកិច្ចការ...",
                                            "Enter assignment title...",
                                        )}
                                        className="asg-input w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 font-medium transition-all shadow-sm"
                                    />
                                </div>

                                <div>
                                    <label className="asg-label block text-sm font-bold text-gray-700 mb-1.5">
                                        {t("មុខវិជ្ជា", "Course")}{" "}
                                        <span className="text-rose-500">*</span>
                                    </label>
                                    <select
                                        name="course_id"
                                        required
                                        value={formData.course_id}
                                        onChange={handleInputChange}
                                        className="asg-input w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 bg-white font-medium text-gray-800 transition-all shadow-sm cursor-pointer"
                                    >
                                        <option value="" disabled>
                                            {t(
                                                "ជ្រើសរើសមុខវិជ្ជា",
                                                "Select Course",
                                            )}
                                        </option>
                                        {modalAvailableCourses.map((course) => (
                                            <option
                                                key={course.id}
                                                value={course.id}
                                            >
                                                {course.course_code
                                                    ? `${course.course_code} - `
                                                    : ""}
                                                {course.course_name}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                        <label className="asg-label block text-sm font-bold text-gray-700 mb-1.5">
                                            {t(
                                                "ថ្ងៃកំណត់ការដាក់កិច្ចការ",
                                                "Due Date",
                                            )}{" "}
                                            <span className="text-rose-500">
                                                *
                                            </span>
                                        </label>
                                        <input
                                            type="datetime-local"
                                            name="due_date"
                                            required
                                            value={formData.due_date}
                                            onChange={handleInputChange}
                                            className="asg-input w-full px-3.5 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 font-medium text-[13px] transition-all shadow-sm cursor-pointer"
                                        />
                                    </div>
                                    <div>
                                        <label className="asg-label block text-sm font-bold text-gray-700 mb-1.5">
                                            {t(
                                                "ពិន្ទុសរុប (20%)",
                                                "Total Score (20%)",
                                            )}{" "}
                                            <span className="text-rose-500">
                                                *
                                            </span>
                                        </label>
                                        <input
                                            type="number"
                                            name="total_score"
                                            min="1"
                                            max="1000"
                                            required
                                            value={formData.total_score}
                                            onChange={handleInputChange}
                                            className="asg-input w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 font-extrabold text-indigo-700 transition-all shadow-sm"
                                        />
                                    </div>
                                </div>

                                {/* ✅ ប្រអប់ភ្ជាប់ឯកសារកិច្ចការ (PDF, Word, Excel, PPT, Image, ZIP) */}
                                <div>
                                    <label className="asg-label block text-sm font-bold text-gray-700 mb-1.5">
                                        {t(
                                            "ភ្ជាប់ឯកសារកិច្ចការ (PDF, Word, ZIP...)",
                                            "Attach Assignment File (PDF, Word, ZIP...)",
                                        )}
                                    </label>

                                    {assignmentFile ? (
                                        <div className="asg-pill-emerald flex items-center justify-between gap-3 p-3.5 rounded-xl border border-emerald-300 bg-emerald-50/70">
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <PaperClipIcon className="h-5 w-5 text-emerald-600 shrink-0" />
                                                <div className="min-w-0">
                                                    <p className="asg-text-primary text-xs sm:text-sm font-bold text-gray-900 truncate">
                                                        {assignmentFile.name}
                                                    </p>
                                                    <p className="asg-text-secondary text-[11px] font-medium text-gray-500">
                                                        {(
                                                            assignmentFile.size /
                                                            1024 /
                                                            1024
                                                        ).toFixed(2)}{" "}
                                                        MB
                                                    </p>
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setAssignmentFile(null)
                                                }
                                                className="p-1.5 text-rose-500 hover:bg-rose-100 rounded-lg cursor-pointer shrink-0"
                                                title={t(
                                                    "ដកឯកសារចេញ",
                                                    "Remove file",
                                                )}
                                            >
                                                <XMarkIcon className="h-4 w-4" />
                                            </button>
                                        </div>
                                    ) : existingFileName &&
                                      !removeExistingFile ? (
                                        <div className="asg-pill-blue flex items-center justify-between gap-3 p-3.5 rounded-xl border border-blue-200 bg-blue-50/70">
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <PaperClipIcon className="h-5 w-5 text-blue-600 shrink-0" />
                                                <span className="asg-text-primary text-xs sm:text-sm font-bold text-gray-800 truncate">
                                                    {existingFileName}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-1.5 shrink-0">
                                                <label
                                                    htmlFor="assignment-file-input"
                                                    className="px-2.5 py-1 text-xs font-bold text-indigo-700 bg-white border border-indigo-200 rounded-lg hover:bg-indigo-50 cursor-pointer"
                                                >
                                                    {t("ប្ដូរឯកសារ", "Replace")}
                                                </label>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setRemoveExistingFile(
                                                            true,
                                                        )
                                                    }
                                                    className="p-1.5 text-rose-500 hover:bg-rose-100 rounded-lg cursor-pointer"
                                                    title={t(
                                                        "លុបឯកសារចេញ",
                                                        "Remove attachment",
                                                    )}
                                                >
                                                    <TrashIcon className="h-4 w-4" />
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <label
                                            htmlFor="assignment-file-input"
                                            className="asg-input flex flex-col items-center justify-center w-full h-28 border-2 border-dashed border-indigo-300 rounded-xl cursor-pointer bg-gray-50/60 hover:bg-indigo-50/40 transition-all"
                                        >
                                            <ArrowUpTrayIcon className="h-7 w-7 text-indigo-500 mb-1.5" />
                                            <span className="asg-text-primary text-xs sm:text-sm font-bold text-gray-700">
                                                {t(
                                                    "ចុចទីនេះដើម្បីជ្រើសរើសឯកសារ PDF ឬ Word",
                                                    "Click here to upload PDF or Word file",
                                                )}
                                            </span>
                                            <span className="asg-text-secondary text-[11px] text-gray-400 mt-0.5">
                                                {t(
                                                    "គាំទ្រ PDF, DOC, DOCX, XLS, PPT, ZIP, រូបភាព (អតិបរមា 20MB)",
                                                    "Supports PDF, DOC, DOCX, XLS, PPT, ZIP, Images (Max 20MB)",
                                                )}
                                            </span>
                                        </label>
                                    )}

                                    <input
                                        id="assignment-file-input"
                                        type="file"
                                        accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.rar,.png,.jpg,.jpeg"
                                        onChange={(e) => {
                                            const f = e.target.files?.[0];
                                            if (f) {
                                                setAssignmentFile(f);
                                                setRemoveExistingFile(false);
                                            }
                                        }}
                                        className="hidden"
                                    />
                                </div>

                                {/* ✅ ការពណ៌នា (Optional — ដាក់ក៏បាន មិនដាក់ក៏បាន) */}
                                <div>
                                    <label className="asg-label block text-sm font-bold text-gray-700 mb-1.5">
                                        {t(
                                            "ការណែនាំបន្ថែម (ដាក់ក៏បាន មិនដាក់ក៏បាន)",
                                            "Additional Instructions (Optional)",
                                        )}
                                    </label>
                                    <textarea
                                        name="description"
                                        rows={3}
                                        value={formData.description}
                                        onChange={handleInputChange}
                                        placeholder={t(
                                            "ឧ. សូមបើកឯកសារ PDF ខាងលើ រួចធ្វើលំហាត់ទី ១ ដល់ ៣ ផ្ញើមកវិញ...",
                                            "e.g. Open the attached PDF and complete exercises 1–3...",
                                        )}
                                        className="asg-input w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 font-medium transition-all resize-none shadow-sm"
                                    />
                                </div>
                            </div>

                            <div className="asg-modal-bar p-6 sm:p-7 border-t border-gray-100 bg-gray-50/50 flex justify-end space-x-3 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setShowAddModal(false);
                                        setFormError("");
                                    }}
                                    className="asg-close-btn px-6 py-3 text-sm font-bold text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-100 transition-all cursor-pointer"
                                >
                                    {t("បោះបង់", "Cancel")}
                                </button>
                                <button
                                    type="submit"
                                    form="assignmentForm"
                                    disabled={isSubmitting}
                                    className="px-6 py-3 text-sm font-bold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 transition-all shadow-md flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                                >
                                    {isSubmitting ? (
                                        <ArrowPathIcon className="h-5 w-5 animate-spin" />
                                    ) : (
                                        <ClipboardDocumentListIcon className="h-5 w-5" />
                                    )}
                                    {editingAssignment
                                        ? t("រក្សាទុកការកែប្រែ", "Save Changes")
                                        : t(
                                              "បង្កើតកិច្ចការ",
                                              "Create Assignment",
                                          )}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* MODAL - 3: Delete Confirmation */}
            {showDeleteModal && (
                <div className="fixed inset-0 m-0 z-50 flex items-center justify-center bg-slate-900/50 md:backdrop-blur-md p-4">
                    <div className="asg-modal-card bg-white rounded-[1.5rem] shadow-2xl w-full max-w-md p-8 animate-fadeIn border border-transparent">
                        <div className="flex items-center text-rose-600 dark:text-rose-400 mb-5">
                            <div className="asg-pill-rose p-2 bg-rose-100 rounded-full mr-3 border border-rose-200">
                                <ExclamationTriangleIcon className="h-6 w-6" />
                            </div>
                            <h3 className="text-xl font-extrabold">
                                {t("បញ្ជាក់ការលុប", "Confirm Deletion")}
                            </h3>
                        </div>
                        <p className="asg-text-secondary text-sm font-medium text-gray-600 mb-4 leading-relaxed">
                            {t(
                                "តើលោកគ្រូ/អ្នកគ្រូប្រាកដជាចង់លុបកិច្ចការ",
                                "Are you sure you want to delete assignment",
                            )}{" "}
                            «
                            <span className="asg-text-primary font-extrabold text-gray-900">
                                {selectedAssignment?.title}
                            </span>
                            » {t("នេះមែនទេ?", "this assignment?")}
                        </p>
                        {deleteError ? (
                            <div className="asg-pill-rose mb-6 p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-rose-600 animate-fadeIn">
                                <ExclamationTriangleIcon className="h-5 w-5 shrink-0 mt-0.5" />
                                <p className="text-xs font-bold leading-relaxed">
                                    {deleteError}
                                </p>
                            </div>
                        ) : (
                            <div className="asg-pill-rose mb-6 text-rose-500 text-xs font-bold bg-rose-50 p-3 rounded-lg border border-rose-100">
                                {t(
                                    "* ការលុបកិច្ចការនេះនឹងធ្វើឱ្យបាត់បង់រាល់ព័ត៌មានពាក់ព័ន្ធ រួមទាំងការដាក់កិច្ចការរបស់សិស្សទាំងស្រុង។",
                                    "* Deleting this assignment will permanently remove all related student submissions.",
                                )}
                            </div>
                        )}
                        <div className="flex justify-end space-x-3">
                            <button
                                type="button"
                                onClick={() => {
                                    setShowDeleteModal(false);
                                    setSelectedAssignment(null);
                                    setDeleteError("");
                                }}
                                className="asg-close-btn px-5 py-2.5 text-sm font-bold text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all cursor-pointer"
                            >
                                {t("បោះបង់", "Cancel")}
                            </button>
                            <button
                                type="button"
                                onClick={confirmDelete}
                                className="px-5 py-2.5 text-sm font-bold text-white bg-rose-600 rounded-xl hover:bg-rose-700 transition-all shadow-md cursor-pointer"
                            >
                                {t("លុបចោល", "Delete")}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL - 4: Preview Assignment Attachment (View Only) */}
      {previewModal.open && (
        <div
          className="fixed inset-0 m-0 z-[60] flex items-center justify-center bg-slate-950/75 md:backdrop-blur-md p-3 sm:p-5"
          onClick={closePreviewModal}
        >
          <div
            className="asg-modal-card bg-white rounded-2xl sm:rounded-[1.5rem] shadow-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden border border-gray-200 dark:border-slate-700 animate-fadeIn"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="asg-modal-bar px-5 py-4 border-b border-gray-100 bg-gray-50/70 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="asg-pill-blue p-2 rounded-xl bg-blue-50 text-blue-600 border border-blue-200 shrink-0">
                  <EyeIcon className="h-5 w-5" />
                </span>
                <h3
                  className="asg-text-primary text-sm sm:text-base font-extrabold text-gray-900 truncate"
                  title={previewModal.title}
                >
                  {previewModal.title}
                </h3>
              </div>

              <button
                type="button"
                onClick={closePreviewModal}
                className="asg-close-btn p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-200 rounded-xl transition-all bg-white border border-gray-200 cursor-pointer shrink-0"
                title={t('បិទ', 'Close')}
              >
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 bg-gray-100/80 dark:bg-slate-900/80 flex items-center justify-center overflow-hidden p-2 sm:p-4">
              {previewModal.loading ? (
                <div className="flex flex-col items-center gap-3 text-indigo-600 dark:text-indigo-400">
                  <ArrowPathIcon className="h-8 w-8 animate-spin" />
                  <p className="text-xs sm:text-sm font-bold">
                    {t('កំពុងផ្ទុកឯកសារ...', 'Loading file preview...')}
                  </p>
                </div>
              ) : previewModal.error ? (
                <div className="text-center space-y-2 p-6">
                  <ExclamationTriangleIcon className="h-10 w-10 text-rose-500 mx-auto" />
                  <p className="text-sm font-bold text-rose-600 dark:text-rose-400">
                    {previewModal.error}
                  </p>
                </div>
              ) : previewModal.blobUrl && previewModal.mimeType.startsWith('image/') ? (
                <img
                  src={previewModal.blobUrl}
                  alt={previewModal.title}
                  className="max-w-full max-h-full object-contain rounded-xl shadow-md"
                />
              ) : previewModal.blobUrl &&
                (previewModal.mimeType.includes('pdf') ||
                  previewModal.title.toLowerCase().endsWith('.pdf')) ? (
                <iframe
                  src={previewModal.blobUrl}
                  title={previewModal.title}
                  className="w-full h-full rounded-xl border border-gray-200 dark:border-slate-700 bg-white"
                />
              ) : (
                <div className="text-center space-y-2 p-6 max-w-md">
                  <DocumentIcon className="h-12 w-12 text-gray-400 mx-auto" />
                  <p className="asg-text-primary text-sm font-extrabold text-gray-800">
                    {t(
                      'ប្រភេទឯកសារនេះមិនគាំទ្រការបង្ហាញផ្ទាល់លើ Browser ទេ (គាំទ្រ PDF និងរូបភាព)',
                      'This file type cannot be previewed inline (PDF and images supported).'
                    )}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

            {/* DARK MODE STYLING */}
            <style>{`
        .asg-table-row + .asg-table-row > td { border-top: 1px solid #f1f5f9; }
        html.dark .asg-page-bg { background-color: transparent !important; }
        html.dark .asg-surface-card,
        html.dark .asg-table-bar,
        html.dark .asg-modal-card,
        html.dark .asg-year-card {
          background-color: #1e293b !important;
          border-color: #334155 !important;
        }
        html.dark .asg-year-card:hover { background-color: #263449 !important; }
        html.dark .asg-modal-bar,
        html.dark .asg-filter-subbar {
          background-color: rgba(15, 23, 42, 0.6) !important;
          border-color: #334155 !important;
        }
        html.dark .asg-text-primary { color: #f8fafc !important; }
        html.dark .asg-text-secondary { color: #94a3b8 !important; }
        html.dark .asg-label { color: #cbd5e1 !important; }
        html.dark .asg-shift-tabs { background-color: #0f172a !important; border-color: #334155 !important; }
        html.dark .asg-shift-btn { color: #94a3b8 !important; }
        html.dark .asg-shift-btn:hover { background-color: #1e293b !important; color: #f8fafc !important; }
        html.dark .asg-shift-count { background-color: #1e293b !important; color: #cbd5e1 !important; }
        html.dark .asg-input { background-color: #0f172a !important; border-color: #334155 !important; color: #f8fafc !important; color-scheme: dark; }
        html.dark .asg-input::placeholder { color: #64748b !important; }
        html.dark .asg-close-btn { background-color: #0f172a !important; border-color: #334155 !important; color: #cbd5e1 !important; }
        html.dark .asg-close-btn:hover { background-color: #334155 !important; color: #ffffff !important; }
        html.dark .asg-table-head { background-color: #0f172a !important; border-color: rgba(51, 65, 85, 0.7) !important; }
        html.dark .asg-table-head th { color: #94a3b8 !important; }
        html.dark .asg-table-body { background-color: #1e293b !important; border-color: #334155 !important; }
        html.dark .asg-table-row + .asg-table-row > td { border-top: 1px solid rgba(51, 65, 85, 0.55) !important; }
        html.dark .asg-table-row:hover { background-color: rgba(59, 130, 246, 0.08) !important; }
        html.dark .asg-code-pill { background-color: #0f172a !important; border-color: #334155 !important; color: #cbd5e1 !important; }
        html.dark .asg-pill-blue { background-color: rgba(59, 130, 246, 0.15) !important; color: #60a5fa !important; border-color: rgba(59, 130, 246, 0.3) !important; }
        html.dark .asg-pill-indigo { background-color: rgba(99, 102, 241, 0.15) !important; color: #818cf8 !important; border-color: rgba(99, 102, 241, 0.3) !important; }
        html.dark .asg-pill-emerald { background-color: rgba(16, 185, 129, 0.15) !important; color: #34d399 !important; border-color: rgba(16, 185, 129, 0.3) !important; }
        html.dark .asg-pill-amber { background-color: rgba(245, 158, 11, 0.15) !important; color: #fbbf24 !important; border-color: rgba(245, 158, 11, 0.3) !important; }
        html.dark .asg-pill-rose { background-color: rgba(244, 63, 94, 0.15) !important; color: #fb7185 !important; border-color: rgba(244, 63, 94, 0.3) !important; }
        html.dark .asg-action-edit { color: #818cf8 !important; }
        html.dark .asg-action-edit:hover { background-color: rgba(99, 102, 241, 0.18) !important; border-color: rgba(99, 102, 241, 0.3) !important; }
        html.dark .asg-action-delete { color: #fb7185 !important; }
        html.dark .asg-action-delete:hover { background-color: rgba(244, 63, 94, 0.18) !important; border-color: rgba(244, 63, 94, 0.3) !important; }
      `}</style>
        </div>
    );
}
