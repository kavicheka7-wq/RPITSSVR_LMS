// src/components/teacher/TeacherManageStudents.jsx
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  UserGroupIcon,
  XMarkIcon,
  MagnifyingGlassIcon,
  AcademicCapIcon,
  ChevronDownIcon,
  BookOpenIcon,
  DocumentIcon,
  Squares2X2Icon,
  CalendarDaysIcon,
  CheckBadgeIcon,
} from '@heroicons/react/24/outline';

// ============================================================================
// 📌 ផ្នែកទី១៖ ប្រព័ន្ធផ្ទុកទិន្នន័យ និងរូបភាពសិស្សល្បឿនលឿន 0ms (Instant Avatar Cache)
// ============================================================================
const CACHE_KEY_SHARED_STUDENTS = 'cached_teacher_students_list_v6';
const CACHE_KEY_SHARED_COURSES = 'cached_teacher_courses_list_v6';
const CACHE_KEY_SHARED_MAP = 'cached_teacher_course_map_v6';
const CACHE_KEY_STUDENT_AVATARS = 'cached_teacher_student_avatars_v2';

const getStudentsCacheKey = (uid) => `cached_teacher_students_list_v8_${uid}`;
const getCoursesCacheKey = (uid) => `cached_teacher_courses_list_v8_${uid}`;
const getCourseMapCacheKey = (uid) => `cached_teacher_course_map_v8_${uid}`;
const getSelectedYearKey = (uid) => `cached_teacher_selected_year_${uid}`;
const getSelectedCourseKey = (uid) => `cached_teacher_selected_course_${uid}`;
const getSelectedShiftKey = (uid) => `cached_teacher_selected_shift_${uid}`;

// ✅ Global In-Memory Cache បែងចែកតាម uid របស់គ្រូម្នាក់ៗ + រក្សារូបភាពសិស្សក្នុង RAM (0ms)
const MEMORY_CACHE = {
  uid: null,
  students: null,
  courses: null,
  courseMap: null,
  avatarMap: null,
  lastFetchedAt: 0,
};

// ✅ អនុគមន៍រត់ការងារធ្ងន់ៗនៅពេល Browser ទំនេរ ដើម្បីកុំឱ្យទាក់អេក្រង់
const runWhenIdle = (fn, fallbackDelay = 300) => {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(fn, { timeout: 1500 });
  } else {
    setTimeout(fn, fallbackDelay);
  }
};

const readStorageJson = (key, fallback) => {
  try {
    const raw =
      sessionStorage.getItem(key) || localStorage.getItem(key);
    return raw !== null ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

// ✅ អានតារាងរូបភាពសិស្ស (Avatar Dictionary) ពី RAM ឬ Storage ភ្លាមៗក្នុង 0ms
const getAvatarMapSync = () => {
  if (MEMORY_CACHE.avatarMap && typeof MEMORY_CACHE.avatarMap === 'object') {
    return MEMORY_CACHE.avatarMap;
  }
  const stored = readStorageJson(CACHE_KEY_STUDENT_AVATARS, {});
  MEMORY_CACHE.avatarMap = stored && typeof stored === 'object' ? stored : {};
  return MEMORY_CACHE.avatarMap;
};

// ✅ បង្រួមរូបភាព Base64 ធំៗរបស់សិស្សម្នាក់ៗឱ្យមកត្រឹម 200x200px HD WebP (រក្សា URL ពី R2 ផ្ទាល់)
const compressStudentAvatarAsync = (studentId, rawDataUrl, onCompressed) => {
  if (!studentId || !rawDataUrl || typeof rawDataUrl !== 'string') return;

  const map = getAvatarMapSync();
  // បើជារូបភាព URL (Cloudflare R2) ឬរូបភាពតូចស្រាប់ (< 25KB) រក្សាទុកភ្លាមៗ
  if (!rawDataUrl.startsWith('data:image') || rawDataUrl.length < 25000) {
    map[studentId] = rawDataUrl;
    if (typeof onCompressed === 'function') onCompressed(studentId, rawDataUrl);
    return;
  }

  // រក្សាទុករូបដើមក្នុង RAM ភ្លាមៗសិន ដើម្បីឱ្យបង្ហាញលើអេក្រង់ភ្លាម 0ms
  if (!map[studentId]) {
    map[studentId] = rawDataUrl;
  }

  runWhenIdle(() => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const maxSize = 200;
          let w = img.width || maxSize;
          let h = img.height || maxSize;
          if (w > h) {
            if (w > maxSize) {
              h = Math.round((h * maxSize) / w);
              w = maxSize;
            }
          } else if (h > maxSize) {
            w = Math.round((w * maxSize) / h);
            h = maxSize;
          }
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, w, h);
          const crispWebp = canvas.toDataURL('image/webp', 0.88);
          const bestImg = crispWebp.length < rawDataUrl.length ? crispWebp : rawDataUrl;
          map[studentId] = bestImg;
          if (typeof onCompressed === 'function') onCompressed(studentId, bestImg);
        } catch {}
      };
      img.src = rawDataUrl;
    } catch {}
  }, 400);
};

// ✅ ភ្ជាប់រូបភាពពី Avatar Dictionary មកដាក់ក្នុងបញ្ជីសិស្សវិញភ្លាមៗក្នុង 0ms
const hydrateStudentsWithAvatars = (list) => {
  if (!Array.isArray(list)) return [];
  const avatarMap = getAvatarMapSync();
  return list.map((stu) => {
    if (!stu || typeof stu !== 'object') return stu;
    const rawImg =
      stu.profile_image ||
      stu.user?.profile_image ||
      avatarMap[stu.id] ||
      avatarMap[stu.user_id] ||
      null;
    if (rawImg && stu.profile_image !== rawImg) {
      return { ...stu, profile_image: rawImg };
    }
    return stu;
  });
};

// ✅ រក្សាទុកបញ្ជីសិស្ស (Slim JSON) និងរូបភាព Thumbnail នៅពេលទំនេរ ធានាមិនទាក់អេក្រង់ និងមិនពេញ localStorage 100%
const persistStudentsAndAvatarsSafely = (uid, studentsList) => {
  if (!Array.isArray(studentsList)) return;

  runWhenIdle(() => {
    const avatarMap = getAvatarMapSync();
    let pendingCompressCount = 0;
    let shouldSaveAvatarMap = false;

    const saveAvatarMapToStorage = () => {
      runWhenIdle(() => {
        try {
          const str = JSON.stringify(avatarMap);
          sessionStorage.setItem(CACHE_KEY_STUDENT_AVATARS, str);
          localStorage.setItem(CACHE_KEY_STUDENT_AVATARS, str);
        } catch {}
      });
    };

    const slimStudents = studentsList.map((stu) => {
      if (!stu || typeof stu !== 'object') return stu;
      const rawImg = stu.profile_image || stu.user?.profile_image || null;

      if (stu.id && rawImg) {
        const existingCached = avatarMap[stu.id];
        if (!rawImg.startsWith('data:image') || rawImg.length < 25000) {
          // ✅ បើជា URL (R2) ឬរូបតូច (< 25KB) ដែលបានប្ដូរថ្មី -> អាប់ដេតភ្លាមៗដោយមិន Loop Save ស្ទួន
          if (existingCached !== rawImg) {
            avatarMap[stu.id] = rawImg;
            shouldSaveAvatarMap = true;
          }
        } else if (!existingCached || existingCached.length > 25000) {
          pendingCompressCount++;
          compressStudentAvatarAsync(stu.id, rawImg, () => {
            pendingCompressCount--;
            if (pendingCompressCount <= 0) {
              saveAvatarMapToStorage();
            }
          });
        }
      }

      const copy = { ...stu };
      if (
        typeof copy.profile_image === 'string' &&
        copy.profile_image.startsWith('data:') &&
        copy.profile_image.length > 25000
      ) {
        copy.profile_image = null;
      }
      if (copy.user && typeof copy.user === 'object') {
        copy.user = {
          id: copy.user.id,
          status: copy.user.status,
          email: copy.user.email,
        };
      }
      return copy;
    });

    if (pendingCompressCount === 0) {
      if (shouldSaveAvatarMap) saveAvatarMapToStorage();
    } else {
      setTimeout(saveAvatarMapToStorage, 400);
    }

    try {
      const serialized = JSON.stringify(slimStudents);
      sessionStorage.setItem(getStudentsCacheKey(uid), serialized);
      localStorage.setItem(getStudentsCacheKey(uid), serialized);
      localStorage.setItem(CACHE_KEY_SHARED_STUDENTS, serialized);
    } catch {}
  });
};

// ✅ អនុគមន៍បិទបាំងផ្នែកកណ្ដាលនៃអ៊ីមែល (ឧ. "classit830@gmail.com" -> "cla*****30@gmail.com")
const maskEmailAddress = (email) => {
  if (!email || typeof email !== 'string' || !email.includes('@')) return email || '';
  const [localPart, domain] = email.split('@');
  if (localPart.length <= 2) return `${localPart[0] || '*'}***@${domain}`;
  if (localPart.length <= 4) return `${localPart.slice(0, 2)}***@${domain}`;
  return `${localPart.slice(0, 3)}*****${localPart.slice(-2)}@${domain}`;
};

// ✅ អនុគមន៍ចាប់យកអត្តសញ្ញាណគ្រូឱ្យជាក់លាក់តាំងពីវិនាទីដំបូង (គាំទ្រទាំង sessionStorage និង localStorage)
const resolveTeacherUid = (contextUser, contextTeacher) => {
  const target = contextUser || contextTeacher;
  if (target) {
    const id =
      target.id ||
      target.user_id ||
      target.teacher?.id ||
      target.email;
    if (id) return String(id);
  }
  try {
    const raw =
      sessionStorage.getItem('user') ||
      sessionStorage.getItem('auth_user') ||
      localStorage.getItem('user') ||
      localStorage.getItem('auth_user') ||
      sessionStorage.getItem('teacher') ||
      localStorage.getItem('teacher');
    if (raw) {
      const parsed = JSON.parse(raw);
      const u = parsed?.user || parsed?.data || parsed;
      const id = u?.id || u?.user_id || u?.teacher?.id || u?.email;
      if (id) return String(id);
    }
  } catch {}
  return 'default_teacher';
};

// ✅ អនុគមន៍កំណត់ប្រភេទវេនសិក្សារបស់សិស្ស (ចន្ទ-សុក្រ vs សៅរ៍-អាទិត្យ)
const normalizeShiftKey = (shiftVal) => {
  const s = (shiftVal || '').toString().trim().toLowerCase();
  if (
    s === 'saturday-sunday' ||
    s.includes('សៅរ៍') ||
    s.includes('សៅរី៍') ||
    s.includes('អាទិត្យ') ||
    s.includes('sat') ||
    s.includes('weekend')
  ) {
    return 'Saturday-Sunday';
  }
  if (
    s === 'monday-friday' ||
    s.includes('ចន្ទ') ||
    s.includes('សុក្រ') ||
    s.includes('mon') ||
    s.includes('weekday')
  ) {
    return 'Monday-Friday';
  }
  return s ? shiftVal : 'Monday-Friday';
};

// ✅ អនុគមន៍ស្រង់យកលេខឆ្នាំសិក្សា (1, 2, 3, 4) យ៉ាងជាក់លាក់
// ✅ អនុគមន៍ស្រង់យកលេខឆ្នាំសិក្សា (1, 2, 3, 4) យ៉ាងជាក់លាក់ (សម្អាត \u200B និងលេខខ្មែរ)
const detectStudentYearNum = (student) => {
  if (!student) return null;

  const normalizeText = (val) =>
    (val ?? '')
      .toString()
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/[០-៩]/g, (ch) => String('០១២៣៤៥៦៧៨៩'.indexOf(ch)))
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
      ''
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
      ''
  );
  m = rawCode.match(/(?:^|[\s\-_(])y([1-4])(?:$|[\s\-_)])/);
  if (m) return m[1];

  return null;
};

// អនុគមន៍តម្រៀបសិស្សតាមអត្តលេខពីតូចទៅធំ
const sortStudentsOldestFirst = (list) => {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => {
    const codeA = (a.student_code || '').toString().trim();
    const codeB = (b.student_code || '').toString().trim();
    if (codeA && codeB && codeA !== codeB) {
      return codeA.localeCompare(codeB, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
    }
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });
};

// ✅ អនុគមន៍ទាញយកបញ្ជី Course IDs ទាំងអស់ដែលសិស្សម្នាក់បានចុះឈ្មោះរៀនពិតប្រាកដ
const extractStudentCourseIds = (student) => {
  if (!student) return [];
  const ids = new Set();

  if (student.course_id) ids.add(String(student.course_id));
  if (student.pivot?.course_id) ids.add(String(student.pivot.course_id));

  if (Array.isArray(student.enrolled_course_ids)) {
    student.enrolled_course_ids.forEach((id) => {
      if (id !== null && id !== undefined) ids.add(String(id));
    });
  }
  if (Array.isArray(student.course_ids)) {
    student.course_ids.forEach((id) => {
      if (id !== null && id !== undefined) ids.add(String(id));
    });
  }
  if (Array.isArray(student.courses)) {
    student.courses.forEach((c) => {
      const cid = c?.id ?? c?.course_id ?? c?.pivot?.course_id ?? c;
      if (cid !== null && cid !== undefined && typeof cid !== 'object')
        ids.add(String(cid));
    });
  }
  if (Array.isArray(student.enrolled_courses)) {
    student.enrolled_courses.forEach((c) => {
      const cid = c?.id ?? c?.course_id ?? c?.pivot?.course_id ?? c;
      if (cid !== null && cid !== undefined && typeof cid !== 'object')
        ids.add(String(cid));
    });
  }
  if (Array.isArray(student.enrollments)) {
    student.enrollments.forEach((e) => {
      const cid = e?.course_id ?? e?.course?.id ?? e;
      if (cid !== null && cid !== undefined && typeof cid !== 'object')
        ids.add(String(cid));
    });
  }

  return Array.from(ids);
};

// ✅ helper ស្រង់ ID សិស្សដែលអាចផ្គូផ្គងជាមួយ courseMap បានទាំងអស់
const getStudentCandidateIds = (student) =>
  [
    student?.id,
    student?.user_id,
    student?.student_id,
    student?.student?.id,
    student?.student?.user_id,
    student?.student_profile?.id,
    student?.student_profile?.user_id,
    student?.user?.id,
  ]
    .filter((v) => v !== undefined && v !== null && v !== '')
    .map((v) => String(v));

// ✅ អនុគមន៍ត្រួតពិនិត្យថាតើសិស្សម្នាក់បានចុះឈ្មោះក្នុងមុខវិជ្ជា (courseId) មែនឬអត់
const isStudentEnrolledInCourse = (student, courseId, courseMap) => {
  if (!student || !courseId) return false;
  const cid = String(courseId);

  const directCourseIds = extractStudentCourseIds(student);
  if (directCourseIds.includes(cid)) {
    return true;
  }

  const mappedIds = courseMap?.[cid];
  if (Array.isArray(mappedIds) && mappedIds.length > 0) {
    const candidateStudentIds = getStudentCandidateIds(student);
    const mappedStrSet = new Set(
      mappedIds.map((item) =>
        typeof item === 'object' && item !== null
          ? String(item.student_id ?? item.user_id ?? item.id ?? '')
          : String(item)
      )
    );
    return candidateStudentIds.some((sid) => mappedStrSet.has(sid));
  }

  return false;
};

// ✅ អនុគមន៍ត្រួតពិនិត្យថាតើសិស្សម្នាក់បានចុះឈ្មោះយ៉ាងហោចណាស់ ១ មុខវិជ្ជារបស់គ្រូដែលបាន Login ឬអត់
const hasStudentEnrolledAnyTeacherCourse = (student, courses, courseMap) => {
  if (!student) return false;
  if (typeof student.is_enrolled_with_teacher === 'boolean') {
    return student.is_enrolled_with_teacher;
  }

  const directIds = extractStudentCourseIds(student);
  if (directIds.length > 0) return true;

  if (Array.isArray(courses) && courses.length > 0) {
    return courses.some((c) =>
      isStudentEnrolledInCourse(student, c.id, courseMap)
    );
  }

  if (courseMap && typeof courseMap === 'object') {
    const candidateStudentIds = getStudentCandidateIds(student);
    return Object.values(courseMap).some((arr) => {
      if (!Array.isArray(arr) || arr.length === 0) return false;
      const mappedStrSet = new Set(
        arr.map((item) =>
          typeof item === 'object' && item !== null
            ? String(item.student_id ?? item.user_id ?? item.id ?? '')
            : String(item)
        )
      );
      return candidateStudentIds.some((sid) => mappedStrSet.has(sid));
    });
  }

  return false;
};

// ✅ អនុគមន៍បញ្ជូនសារជូនដំណឹងចូលរូបកណ្ដឹងលើ Navbar
const pushLocalNotification = (notif) => {
  try {
    const userObjStr =
      sessionStorage.getItem('auth_user') ||
      sessionStorage.getItem('user') ||
      localStorage.getItem('auth_user') ||
      localStorage.getItem('user');
    let uid = 'default';
    let role = 'teacher';
    if (userObjStr) {
      const userObj = JSON.parse(userObjStr);
      const u = userObj?.user || userObj?.data || userObj;
      uid = u?.id || u?.user_id || u?.email || 'default';
      if (u?.role) {
        const rName =
          typeof u.role === 'string'
            ? u.role
            : u.role.role_name || u.role.name || 'teacher';
        role = rName.toString().toLowerCase();
      }
    }

    const keysToUpdate = Array.from(
      new Set([`lms_notifs_teacher_${uid}`, `lms_notifs_${role}_${uid}`])
    );

    const newNotif = {
      id: `local_act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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

    window.dispatchEvent(new Event('lms_notifications_sync_event'));
  } catch (e) {
    console.error('Local notification error:', e);
  }
};

const TeacherManageStudents = () => {
  const { t, language } = useLanguage();
  const { user, teacher } = useAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [failedAvatars, setFailedAvatars] = useState({});
  const abortControllerRef = useRef(null);
  const appliedRouteCourseRef = useRef('');

  const initialRouteCourseId =
    searchParams.get('course_id') || location.state?.courseId || '';

  const currentTeacherId = useMemo(
    () => resolveTeacherUid(user, teacher),
    [user, teacher]
  );

  if (MEMORY_CACHE.uid && MEMORY_CACHE.uid !== currentTeacherId) {
    MEMORY_CACHE.students = null;
    MEMORY_CACHE.courses = null;
    MEMORY_CACHE.courseMap = null;
    MEMORY_CACHE.lastFetchedAt = 0;
  }
  MEMORY_CACHE.uid = currentTeacherId;

  // ✅ ១. អានបញ្ជីសិស្ស និងភ្ជាប់រូបភាពពី Cache ភ្លាមៗក្នុង 0 វិនាទី
  const [students, setStudents] = useState(() => {
    if (Array.isArray(MEMORY_CACHE.students)) {
      return hydrateStudentsWithAvatars(MEMORY_CACHE.students);
    }
    const fromUserKey = readStorageJson(
      getStudentsCacheKey(currentTeacherId),
      null
    );
    if (Array.isArray(fromUserKey)) {
      const hydrated = hydrateStudentsWithAvatars(fromUserKey);
      MEMORY_CACHE.students = hydrated;
      return hydrated;
    }
    const fallback = readStorageJson(CACHE_KEY_SHARED_STUDENTS, []);
    return Array.isArray(fallback) ? hydrateStudentsWithAvatars(fallback) : [];
  });

  const [courses, setCourses] = useState(() => {
    if (Array.isArray(MEMORY_CACHE.courses)) return MEMORY_CACHE.courses;
    const cached =
      readStorageJson(getCoursesCacheKey(currentTeacherId), null) ||
      readStorageJson(CACHE_KEY_SHARED_COURSES, []);
    const validCourses = Array.isArray(cached) ? cached : [];
    MEMORY_CACHE.courses = validCourses;
    return validCourses;
  });

  const [courseMap, setCourseMap] = useState(() => {
    if (MEMORY_CACHE.courseMap) return MEMORY_CACHE.courseMap;
    const cached =
      readStorageJson(getCourseMapCacheKey(currentTeacherId), null) ||
      readStorageJson(CACHE_KEY_SHARED_MAP, {});
    MEMORY_CACHE.courseMap = cached || {};
    return cached || {};
  });

  const [searchTerm, setSearchTerm] = useState('');

  const [selectedYear, setSelectedYear] = useState(() => {
    if (initialRouteCourseId) {
      const enrolledInRouteCourse = (MEMORY_CACHE.students || []).find((s) =>
        isStudentEnrolledInCourse(
          s,
          initialRouteCourseId,
          MEMORY_CACHE.courseMap
        )
      );
      const detectedY = detectStudentYearNum(enrolledInRouteCourse);
      if (detectedY) return detectedY;
    }
    try {
      return sessionStorage.getItem(getSelectedYearKey(currentTeacherId)) || 'all';
    } catch {
      return 'all';
    }
  });

  const [selectedCourse, setSelectedCourse] = useState(() => {
    if (initialRouteCourseId) return String(initialRouteCourseId);
    try {
      const savedYear =
        sessionStorage.getItem(getSelectedYearKey(currentTeacherId)) || 'all';
      if (savedYear === 'all') return '';
      return sessionStorage.getItem(getSelectedCourseKey(currentTeacherId)) || '';
    } catch {
      return '';
    }
  });

  const [selectedShift, setSelectedShift] = useState(() => {
    try {
      return sessionStorage.getItem(getSelectedShiftKey(currentTeacherId)) || 'all';
    } catch {
      return 'all';
    }
  });

  useEffect(() => {
    if (!initialRouteCourseId || students.length === 0) return;
    const cid = String(initialRouteCourseId);
    if (appliedRouteCourseRef.current === cid) return;

    setSelectedCourse(cid);
    const enrolledStudent = students.find((s) =>
      isStudentEnrolledInCourse(s, cid, courseMap)
    );
    const detectedY = detectStudentYearNum(enrolledStudent);
    if (detectedY) {
      setSelectedYear(detectedY);
    }
    appliedRouteCourseRef.current = cid;
  }, [initialRouteCourseId, students, courseMap]);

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
          s.gender,
          s.email,
          s.phone,
          s.batch_year,
          s.degree_level,
          s.study_shift,
          s.user?.status ?? s.status,
          s.department?.id ?? s.department_id,
          extractStudentCourseIds(s).join(','),
          s.is_enrolled_with_teacher,
          typeof s.profile_image === 'string'
            ? `${s.profile_image.length}:${s.profile_image.slice(0, 40)}`
            : '',
        ].join(':')
      )
      .join('|');
  }, []);

  const fetchStudentsAndCourses = useCallback(
    async (forceRefresh = false) => {
      if (!forceRefresh) {
        const cachedStd = readStorageJson(
          getStudentsCacheKey(currentTeacherId),
          null
        );
        const cachedCrs = readStorageJson(
          getCoursesCacheKey(currentTeacherId),
          null
        );
        const cachedMap = readStorageJson(
          getCourseMapCacheKey(currentTeacherId),
          null
        );

        if (Array.isArray(cachedStd)) {
          const hydrated = hydrateStudentsWithAvatars(cachedStd);
          setStudents(hydrated);
          MEMORY_CACHE.students = hydrated;
        }
        if (Array.isArray(cachedCrs)) {
          setCourses(cachedCrs);
          MEMORY_CACHE.courses = cachedCrs;
        }
        if (cachedMap) {
          setCourseMap(cachedMap);
          MEMORY_CACHE.courseMap = cachedMap;
        }
      }

      const now = Date.now();
      if (
        !forceRefresh &&
        MEMORY_CACHE.uid === currentTeacherId &&
        Array.isArray(MEMORY_CACHE.students) &&
        MEMORY_CACHE.students.length > 0 &&
        Array.isArray(MEMORY_CACHE.courses) &&
        MEMORY_CACHE.courseMap &&
        now - MEMORY_CACHE.lastFetchedAt < 10000
      ) {
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;

      api
        .get('/teacher/students', { signal: controller.signal })
        .then((stdRes) => {
          if (controller.signal.aborted || stdRes.data?.error_debug) return;
          const rawStd = stdRes.data?.data ?? stdRes.data ?? [];
          const latestStudents = Array.isArray(rawStd)
            ? rawStd
            : Array.isArray(rawStd?.data)
            ? rawStd.data
            : [];

          const hydrated = hydrateStudentsWithAvatars(latestStudents);
          const studentsChanged =
            buildStudentsSig(MEMORY_CACHE.students) !==
            buildStudentsSig(hydrated);

          MEMORY_CACHE.uid = currentTeacherId;
          MEMORY_CACHE.lastFetchedAt = Date.now();

          if (studentsChanged) {
            persistStudentsAndAvatarsSafely(currentTeacherId, latestStudents);
            setStudents(hydrated);
            MEMORY_CACHE.students = hydrated;
          }

          if (stdRes.data?.course_students_map) {
            const newMapStr = JSON.stringify(stdRes.data.course_students_map);
            if (JSON.stringify(MEMORY_CACHE.courseMap) !== newMapStr) {
              setCourseMap(stdRes.data.course_students_map);
              MEMORY_CACHE.courseMap = stdRes.data.course_students_map;
              runWhenIdle(() => {
                try {
                  sessionStorage.setItem(
                    getCourseMapCacheKey(currentTeacherId),
                    newMapStr
                  );
                  localStorage.setItem(
                    getCourseMapCacheKey(currentTeacherId),
                    newMapStr
                  );
                  localStorage.setItem(CACHE_KEY_SHARED_MAP, newMapStr);
                } catch (e) {}
              });
            }
          }
        })
        .catch((error) => {
          if (error.name === 'CanceledError' || error.code === 'ERR_CANCELED') {
            return;
          }
          console.error('Error syncing teacher students:', error);
        });

      api
        .get('/teacher/courses', { signal: controller.signal })
        .then((crsRes) => {
          if (controller.signal.aborted || crsRes.data?.error_debug) return;
          const rawCrs = crsRes.data?.data ?? crsRes.data ?? [];
          const latestCourses = Array.isArray(rawCrs)
            ? rawCrs
            : Array.isArray(rawCrs?.data)
            ? rawCrs.data
            : [];

          const newCrsStr = JSON.stringify(latestCourses);
          if (JSON.stringify(MEMORY_CACHE.courses) !== newCrsStr) {
            setCourses(latestCourses);
            MEMORY_CACHE.courses = latestCourses;
            runWhenIdle(() => {
              try {
                sessionStorage.setItem(
                  getCoursesCacheKey(currentTeacherId),
                  newCrsStr
                );
                localStorage.setItem(
                  getCoursesCacheKey(currentTeacherId),
                  newCrsStr
                );
                localStorage.setItem(CACHE_KEY_SHARED_COURSES, newCrsStr);
              } catch (e) {}
            });
          }
        })
        .catch(() => {});
    },
    [currentTeacherId, buildStudentsSig]
  );

  useEffect(() => {
    fetchStudentsAndCourses(false);

    const handleVisibilityOrFocus = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - MEMORY_CACHE.lastFetchedAt > 5000
      ) {
        fetchStudentsAndCourses(true);
      }
    };

    const syncInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchStudentsAndCourses(true);
      }
    }, 60000);

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      clearInterval(syncInterval);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [fetchStudentsAndCourses]);

  // ============================================================================
  // 📌 ផ្នែកទី៣៖ ការគណនាចំនួនសិស្សលើកាតឆ្នាំទី១-ទី៤ និងការច្រោះមុខវិជ្ជា
  // ============================================================================
  const isSpecificShiftSelected =
    selectedShift !== 'all' && selectedShift !== '';

  const getYearTextLabel = useCallback(
    (yearNum) => {
      if (yearNum === '1') return t('ឆ្នាំទី១', 'Year 1');
      if (yearNum === '2') return t('ឆ្នាំទី២', 'Year 2');
      if (yearNum === '3') return t('ឆ្នាំទី៣', 'Year 3');
      if (yearNum === '4') return t('ឆ្នាំទី៤', 'Year 4');
      return '';
    },
    [t]
  );

  const yearCounts = useMemo(() => {
    const counts = { all: 0, '1': 0, '2': 0, '3': 0, '4': 0 };
    if (!Array.isArray(students)) return counts;

    counts.all = students.length;
    students.forEach((s) => {
      const y = detectStudentYearNum(s);
      if (y && counts[y] !== undefined) {
        counts[y] += 1;
      }
    });
    return counts;
  }, [students]);

  const enrichedCourses = useMemo(() => {
    if (!Array.isArray(courses)) return [];

    return courses.map((course) => {
      const cid = String(course.id);

      const enrolledList = (students || []).filter((s) =>
        isStudentEnrolledInCourse(s, cid, courseMap)
      );

      const yearFreq = {};
      enrolledList.forEach((s) => {
        const y = detectStudentYearNum(s);
        if (y) {
          yearFreq[y] = (yearFreq[y] || 0) + 1;
        }
      });

      const backendYears = Array.isArray(course.enrolled_years)
        ? course.enrolled_years
            .map((y) => String(y))
            .filter((y) => ['1', '2', '3', '4'].includes(y))
        : [];

      let sortedYears =
        Object.keys(yearFreq).length > 0
          ? Object.keys(yearFreq).sort()
          : Array.from(new Set(backendYears)).sort();

      // ✅ ទី១៖ ដាក់អាទិភាពលើឆ្នាំសិស្សដែលចុះឈ្មោះពិតប្រាកដមុនគេ
      let primaryYear = null;
      if (Object.keys(yearFreq).length > 0) {
        primaryYear = sortedYears.reduce((a, b) =>
          (yearFreq[a] || 0) >= (yearFreq[b] || 0) ? a : b
        );
      } else if (
        course.primary_year &&
        ['1', '2', '3', '4'].includes(String(course.primary_year))
      ) {
        primaryYear = String(course.primary_year);
      } else if (sortedYears.length > 0) {
        primaryYear = sortedYears[0];
      }

      // ✅ ទី២៖ បើមិនទាន់មានសិស្សចុះឈ្មោះទេ ទើបឆែកលេខឆ្នាំពីឈ្មោះ ឬកូដមុខវិជ្ជា (មិនឆែក description)
      if (!primaryYear) {
        const fromCourseText = detectStudentYearNum({
          batch_year: `${course.year || ''} ${course.course_code || ''} ${course.course_name || ''}`,
        });
        if (fromCourseText) {
          primaryYear = fromCourseText;
          sortedYears = [fromCourseText];
        }
      }

      return {
        ...course,
        enrolledCount: enrolledList.length,
        enrolledYears: sortedYears,
        yearsInCourse: sortedYears,
        primaryYear: primaryYear ? String(primaryYear) : 'other',
      };
    });
  }, [courses, students, courseMap]);

  const visibleCoursesForSelectedYear = useMemo(() => {
    if (selectedYear === 'all' || !selectedYear) return [];
    const targetYear = String(selectedYear);

    const studentsInThisYear = (students || []).filter(
      (s) => detectStudentYearNum(s) === targetYear
    );

    // ✅ បង្ហាញតែមុខវិជ្ជាដែលត្រូវនឹងឆ្នាំនេះពិតប្រាកដ (ឈប់ទាញមុខវិជ្ជាឆ្នាំផ្សេងមកលាយឡំ)
    return enrichedCourses.filter(
      (course) =>
        studentsInThisYear.some((s) =>
          isStudentEnrolledInCourse(s, course.id, courseMap)
        ) ||
        (Array.isArray(course.yearsInCourse) &&
          course.yearsInCourse.includes(targetYear))
    );
  }, [enrichedCourses, students, courseMap, selectedYear]);

  const handleSelectYearCard = (yearKey) => {
    setSelectedYear(yearKey);
    setSelectedCourse('');
    try {
      sessionStorage.setItem(getSelectedYearKey(currentTeacherId), yearKey);
      sessionStorage.removeItem(getSelectedCourseKey(currentTeacherId));
    } catch {}
  };

  const handleCourseChange = (e) => {
    const newCourseId = e.target.value;
    setSelectedCourse(newCourseId);
    try {
      sessionStorage.setItem(getSelectedCourseKey(currentTeacherId), newCourseId);
    } catch {}
  };

  const handleSelectShiftTab = (shiftKey) => {
    setSelectedShift(shiftKey);
    try {
      sessionStorage.setItem(getSelectedShiftKey(currentTeacherId), shiftKey);
    } catch {}
  };

  const getStudentExtraDepartmentNames = useCallback(
    (student) => {
      if (!student || !Array.isArray(courses) || courses.length === 0) return [];
      const primaryDeptName = (
        student.department?.department_name ||
        student.department?.name ||
        ''
      ).trim();

      const extraNames = new Set();

      courses.forEach((matchedCourse) => {
        if (isStudentEnrolledInCourse(student, matchedCourse.id, courseMap)) {
          const cDeptName = (
            matchedCourse?.department?.department_name ||
            matchedCourse?.department?.name ||
            ''
          ).trim();
          if (cDeptName && cDeptName !== primaryDeptName) {
            extraNames.add(cDeptName);
          }
        }
      });

      return Array.from(extraNames);
    },
    [courses, courseMap]
  );

  // ✅ ច្រោះបញ្ជីសិស្សតាម «កាតឆ្នាំសិក្សា» និងតាម «មុខវិជ្ជា»
  const studentsByYearAndCourse = useMemo(() => {
    if (!Array.isArray(students)) return [];

    return students.filter((student) => {
      if (selectedYear !== 'all' && selectedYear !== '') {
        const stuYear = detectStudentYearNum(student);
        if (stuYear !== String(selectedYear)) return false;
      }

      if (selectedYear !== 'all' && selectedCourse !== '') {
        if (selectedCourse === 'not_enrolled') {
          return !hasStudentEnrolledAnyTeacherCourse(
            student,
            courses,
            courseMap
          );
        }
        return isStudentEnrolledInCourse(student, selectedCourse, courseMap);
      }

      return true;
    });
  }, [students, courses, courseMap, selectedYear, selectedCourse]);

  const shiftCounts = useMemo(() => {
    let monFri = 0;
    let satSun = 0;

    studentsByYearAndCourse.forEach((s) => {
      const norm = normalizeShiftKey(s.study_shift);
      if (norm === 'Saturday-Sunday') satSun += 1;
      else monFri += 1;
    });

    return {
      all: studentsByYearAndCourse.length,
      'Monday-Friday': monFri,
      'Saturday-Sunday': satSun,
    };
  }, [studentsByYearAndCourse]);

  const filteredStudents = useMemo(() => {
    const search = searchTerm.toLowerCase().trim();

    const filtered = studentsByYearAndCourse.filter((student) => {
      const matchesShift =
        !isSpecificShiftSelected ||
        normalizeShiftKey(student.study_shift) === selectedShift;
      if (!matchesShift) return false;

      if (!search) return true;
      const fullName = `${student.first_name || ''} ${student.last_name || ''}`.toLowerCase();
      const reverseName = `${student.last_name || ''} ${student.first_name || ''}`.toLowerCase();
      const deptName = (
        student.department?.name ||
        student.department?.department_name ||
        ''
      ).toLowerCase();

      return (
        fullName.includes(search) ||
        reverseName.includes(search) ||
        student.first_name?.toLowerCase()?.includes(search) ||
        student.last_name?.toLowerCase()?.includes(search) ||
        student.email?.toLowerCase()?.includes(search) ||
        student.phone?.toLowerCase()?.includes(search) ||
        student.student_code?.toLowerCase()?.includes(search) ||
        student.batch_year?.toString().toLowerCase()?.includes(search) ||
        deptName.includes(search)
      );
    });

    return sortStudentsOldestFirst(filtered);
  }, [studentsByYearAndCourse, selectedShift, isSpecificShiftSelected, searchTerm]);

  // ============================================================================
  // 📌 ផ្នែកទី៤៖ មុខងារបកប្រែផ្លាកព័ត៌មាន និងនាំចេញឯកសារ Excel (.xlsx)
  // ============================================================================
  const getGenderLabel = (gender) => {
    const g = (gender || '').toString().trim().toLowerCase();
    if (language === 'km') {
      if (g === 'male' || g === 'm' || g === 'ប្រុស') return 'ប្រុស';
      if (g === 'female' || g === 'f' || g === 'ស្រី') return 'ស្រី';
      return gender ? 'ផ្សេងៗ' : '—';
    }
    if (g === 'male' || g === 'm' || g === 'ប្រុស') return 'Male';
    if (g === 'female' || g === 'f' || g === 'ស្រី') return 'Female';
    return gender || '—';
  };

  const isFemaleGender = (gender) => {
    const g = (gender || '').toString().trim().toLowerCase();
    return g === 'female' || g === 'f' || g === 'ស្រី';
  };

  const getStudyShiftLabel = (shift) => {
    const norm = normalizeShiftKey(shift);
    if (language === 'km') {
      const shifts = {
        'Monday-Friday': 'ចន្ទ-សុក្រ',
        'Saturday-Sunday': 'សៅរ៍-អាទិត្យ',
      };
      return shifts[norm] || shift || '—';
    }
    return norm || shift || '—';
  };

  const getDegreeLevelLabel = (level) => {
    if (language === 'km') {
      const levels = {
        'Associate Degree': 'បរិញ្ញាបត្ររង',
        'Bachelor Degree': 'បរិញ្ញាបត្រ',
        'Master Degree': 'បរិញ្ញាបត្រជាន់ខ្ពស់',
      };
      return levels[level] || level || '—';
    }
    return level || '—';
  };

  // ✅ គាំទ្រទាំងរូបភាព Base64 Data URI ក្នុង Database លើ Railway និង URL ធម្មតា
  const getProfileImageUrl = useCallback((imagePath) => {
    if (!imagePath || typeof imagePath !== 'string') return null;
    const trimmed = imagePath.trim();
    if (!trimmed) return null;
    if (
      trimmed.startsWith('data:') ||
      trimmed.startsWith('http://') ||
      trimmed.startsWith('https://') ||
      trimmed.startsWith('blob:')
    ) {
      return trimmed;
    }
    const baseUrl = (
      import.meta.env.VITE_API_URL || 'http://localhost:8000'
    ).replace(/\/api\/?$/, '');
    const cleanPath = trimmed.replace(/^\/?storage\//, '').replace(/^\/+/, '');
    return `${baseUrl}/storage/${cleanPath}`;
  }, []);

  const applyExcelStyling = (XLSX, worksheet, colWidths = [], textColumnIndices = []) => {
    if (!worksheet || !worksheet['!ref']) return;
    const range = XLSX.utils.decode_range(worksheet['!ref']);

    for (let R = range.s.r; R <= range.e.r; ++R) {
      for (let C = range.s.c; C <= range.e.c; ++C) {
        const cellAddress = XLSX.utils.encode_cell({ r: R, c: C });
        if (!worksheet[cellAddress]) {
          worksheet[cellAddress] = { t: 's', v: '' };
        }

        const isHeader = R === 0;
        const isTextCol = !isHeader && textColumnIndices.includes(C);

        if (isTextCol) {
          worksheet[cellAddress].t = 's';
          worksheet[cellAddress].z = '@';
          if (
            worksheet[cellAddress].v !== undefined &&
            worksheet[cellAddress].v !== null
          ) {
            worksheet[cellAddress].v = String(worksheet[cellAddress].v);
          }
        }

        worksheet[cellAddress].s = {
          font: {
            name: 'Khmer OS Siemreap',
            sz: isHeader ? 11 : 10,
            bold: isHeader,
            color: { rgb: isHeader ? 'FFFFFF' : '1E293B' },
          },
          fill: {
            fgColor: {
              rgb: isHeader ? '1E3A8A' : R % 2 === 1 ? 'FFFFFF' : 'F8FAFC',
            },
          },
          alignment: {
            vertical: 'center',
            horizontal: isHeader ? 'center' : 'left',
            wrapText: true,
          },
          ...(isTextCol ? { numFmt: '@' } : {}),
          border: {
            top: { style: 'thin', color: { rgb: 'CBD5E1' } },
            bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
            left: { style: 'thin', color: { rgb: 'CBD5E1' } },
            right: { style: 'thin', color: { rgb: 'CBD5E1' } },
          },
        };
      }
    }

    if (colWidths.length > 0) {
      worksheet['!cols'] = colWidths;
    }

    const rows = [];
    for (let R = range.s.r; R <= range.e.r; ++R) {
      rows.push({ hpt: R === 0 ? 28 : 22 });
    }
    worksheet['!rows'] = rows;
  };

  const activeCourseObj = useMemo(() => {
    if (
      selectedYear === 'all' ||
      !selectedCourse ||
      selectedCourse === 'not_enrolled'
    )
      return null;
    return (
      enrichedCourses.find((c) => String(c.id) === String(selectedCourse)) ||
      null
    );
  }, [selectedYear, selectedCourse, enrichedCourses]);

  // ✅ ទាញ Library xlsx-js-style តែពេលគ្រូចុចប៊ូតុង Export Excel ប៉ុណ្ណោះ (កាត់បន្ថយទំហំទំព័រដំបូង ~1MB)
  const handleExportExcel = async () => {
    if (!filteredStudents || filteredStudents.length === 0) {
      return;
    }

    const { default: XLSX } = await import('xlsx-js-style');

    const sortedForExport = sortStudentsOldestFirst(filteredStudents);

    const exportData = sortedForExport.map((student, idx) => {
      const isActive =
        (student.user?.status || student.status || 'active') === 'active';
      const primaryDept =
        student.department?.department_name ||
        student.department?.name ||
        '—';
      const extraDepts = getStudentExtraDepartmentNames(student);
      const deptDisplay =
        extraDepts.length > 0
          ? `${primaryDept} + ${extraDepts.join(' + ')}`
          : primaryDept;

      return {
        'ល.រ': idx + 1,
        'អត្តលេខសិស្ស': student.student_code || '',
        'នាមខ្លួន': student.first_name || '',
        'នាមត្រកូល': student.last_name || '',
        'ភេទ': getGenderLabel(student.gender),
        'អ៊ីមែល': maskEmailAddress(student.email || ''),
        'លេខទូរស័ព្ទ': student.phone || '',
        'ដេប៉ាតឺម៉ង់': deptDisplay,
        'ជំនាន់/ឆ្នាំសិក្សា': student.batch_year || '—',
        'កម្រិតសិក្សា': getDegreeLevelLabel(student.degree_level),
        'វេនសិក្សា': getStudyShiftLabel(student.study_shift),
        'ស្ថានភាព': isActive ? t('សកម្ម', 'Active') : t('អសកម្ម', 'Inactive'),
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const colWidths = [
      { wch: 8 },
      { wch: 18 },
      { wch: 18 },
      { wch: 18 },
      { wch: 10 },
      { wch: 28 },
      { wch: 16 },
      { wch: 26 },
      { wch: 22 },
      { wch: 18 },
      { wch: 16 },
      { wch: 14 },
    ];
    applyExcelStyling(XLSX, worksheet, colWidths, [1, 6]);

    const yearSuffix = selectedYear !== 'all' ? `_Year${selectedYear}` : '';
    const courseSuffix = activeCourseObj?.course_code
      ? `_${activeCourseObj.course_code}`
      : '';
    const shiftSuffix = isSpecificShiftSelected ? `_${selectedShift}` : '';
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'My_Students');
    XLSX.writeFile(
      workbook,
      `My_Department_Students${yearSuffix}${courseSuffix}${shiftSuffix}_${new Date().toISOString().slice(0, 10)}.xlsx`
    );

    const exportScopeKm = activeCourseObj
      ? `មុខវិជ្ជា «${activeCourseObj.course_name}»`
      : selectedYear !== 'all'
      ? getYearTextLabel(selectedYear)
      : 'ទាំងអស់';

    pushLocalNotification({
      titleKm: 'បាននាំចេញទិន្នន័យសិស្សទៅ Excel',
      titleEn: 'Students Exported to Excel',
      descKm: `បញ្ជីសិស្ស (${exportScopeKm} - ${filteredStudents.length} នាក់) ត្រូវបានទាញយកជា Excel ជោគជ័យ។`,
      descEn: `Exported ${filteredStudents.length} students to Excel successfully.`,
      category: 'export',
      link: '/students',
    });
  };

  const yearCardsConfig = [
    {
      key: 'all',
      titleKm: 'សិស្សសរុប',
      titleEn: 'Total Students',
      subtitleKm: 'គ្រប់ឆ្នាំសិក្សាទាំងអស់',
      subtitleEn: 'All Academic Years',
      count: yearCounts.all,
      activeGradient:
        'from-blue-600 to-indigo-700 text-white border-blue-600 shadow-blue-500/20',
      iconBgActive: 'bg-white/20 text-white',
      iconBgInactive: 'bg-blue-50 text-blue-600 border-blue-100 tstd-badge-blue',
    },
    {
      key: '1',
      titleKm: 'និស្សិតឆ្នាំទី១',
      titleEn: 'Year 1 Students',
      subtitleKm: 'កម្រិតឆ្នាំសិក្សាទី ១',
      subtitleEn: 'First Year Level',
      count: yearCounts['1'],
      activeGradient:
        'from-emerald-600 to-teal-700 text-white border-emerald-600 shadow-emerald-500/20',
      iconBgActive: 'bg-white/20 text-white',
      iconBgInactive:
        'bg-emerald-50 text-emerald-600 border-emerald-100 tstd-badge-emerald',
    },
    {
      key: '2',
      titleKm: 'និស្សិតឆ្នាំទី២',
      titleEn: 'Year 2 Students',
      subtitleKm: 'កម្រិតឆ្នាំសិក្សាទី ២',
      subtitleEn: 'Second Year Level',
      count: yearCounts['2'],
      activeGradient:
        'from-indigo-600 to-violet-700 text-white border-indigo-600 shadow-indigo-500/20',
      iconBgActive: 'bg-white/20 text-white',
      iconBgInactive:
        'bg-indigo-50 text-indigo-600 border-indigo-100 tstd-badge-indigo',
    },
    {
      key: '3',
      titleKm: 'និស្សិតឆ្នាំទី៣',
      titleEn: 'Year 3 Students',
      subtitleKm: 'កម្រិតឆ្នាំសិក្សាទី ៣',
      subtitleEn: 'Third Year Level',
      count: yearCounts['3'],
      activeGradient:
        'from-amber-500 to-orange-600 text-white border-amber-500 shadow-amber-500/20',
      iconBgActive: 'bg-white/20 text-white',
      iconBgInactive:
        'bg-amber-50 text-amber-600 border-amber-100 tstd-badge-amber',
    },
    {
      key: '4',
      titleKm: 'និស្សិតឆ្នាំទី៤',
      titleEn: 'Year 4 Students',
      subtitleKm: 'កម្រិតឆ្នាំសិក្សាទី ៤',
      subtitleEn: 'Fourth Year Level',
      count: yearCounts['4'],
      activeGradient:
        'from-rose-600 to-pink-700 text-white border-rose-600 shadow-rose-500/20',
      iconBgActive: 'bg-white/20 text-white',
      iconBgInactive: 'bg-rose-50 text-rose-600 border-rose-100 tstd-badge-rose',
    },
  ];

  const canShowExportExcel =
    (selectedYear !== 'all' || selectedCourse !== '') &&
    filteredStudents.length > 0;

  // ✅ អត្ថបទ "គ្មានទិន្នន័យ" ប្រើរួមគ្នាទាំងតារាង (Desktop/iPad) និងកាត (Phone)
  const emptyMessage = selectedCourse
    ? t(
        `មិនទាន់មានសិស្សចុះឈ្មោះក្នុងមុខវិជ្ជា «${activeCourseObj?.course_name || ''}» នៅឡើយទេ`,
        'No students enrolled in this course yet'
      )
    : selectedYear !== 'all'
    ? t(
        `មិនទាន់មាននិស្សិតក្នុង ${getYearTextLabel(selectedYear)} នៅឡើយទេ`,
        `No students found in ${getYearTextLabel(selectedYear)}`
      )
    : searchTerm || isSpecificShiftSelected
    ? t('មិនឃើញមានសិស្សតាមការស្វែងរកនេះទេ', 'No matching students found')
    : t('មិនទាន់មានសិស្សនៅឡើយទេ', 'No students available yet');

  return (
    <div className="tstd-page-bg px-3 py-3 sm:p-6 max-w-7xl mx-auto bg-gray-50 min-h-screen space-y-6 pb-28 lg:pb-10">
      
      {/* ------------------------------------------------------------------ */}
      {/* 1. Header Banner                                                   */}
      {/* ------------------------------------------------------------------ */}
      <div className="relative overflow-hidden rounded-[1.5rem] bg-gradient-to-r from-blue-950 via-blue-900 to-indigo-950 text-white p-5 sm:p-8 shadow-xl border border-blue-900">
        {/* ✅ លាក់ Blur ធំៗលើទូរស័ព្ទដើម្បីកុំឱ្យធ្លាក់ FPS ពេលអូស */}
        <div className="hidden md:block absolute top-0 right-0 w-64 h-64 bg-yellow-500/5 rounded-full blur-3xl pointer-events-none"></div>
        <div className="hidden md:block absolute -bottom-10 -left-10 w-48 h-48 bg-blue-500/10 rounded-full blur-2xl pointer-events-none"></div>

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-3">
            <h1 className="text-2xl sm:text-[28px] lg:text-3xl font-extrabold tracking-tight flex items-center gap-3">
              <div className="p-3 bg-white/10 md:backdrop-blur-md rounded-xl border border-white/20 shrink-0">
                <UserGroupIcon className="h-7 w-7 sm:h-8 sm:w-8 text-yellow-400" />
              </div>
              <span>{t('សិស្សក្នុងមុខវិជ្ជារបស់ខ្ញុំ', 'My Enrolled Students')}</span>
            </h1>
            <p className="text-blue-200/80 text-xs sm:text-sm max-w-xl font-medium leading-relaxed">
              {selectedYear === 'all'
                ? t(
                    'សូមចុចជ្រើសរើសកាតឆ្នាំសិក្សា (ឆ្នាំទី១-ទី៤) ខាងក្រោម ដើម្បីមើលមុខវិជ្ជា និងទាញយកទិន្នន័យ Excel។',
                    'Select an academic year card (Year 1–4) below to filter by course and export Excel data.'
                  )
                : t(
                    'មើល ស្វែងរកតាមមុខវិជ្ជា វេនសិក្សា និងទាញយកបញ្ជីឈ្មោះសិស្សដែលបានចុះឈ្មោះចូលរៀន។',
                    'View, filter by course and study shift, and export enrolled students.'
                  )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0 w-full md:w-auto">
            {canShowExportExcel && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="w-full md:w-auto inline-flex items-center justify-center px-5 py-3 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-xl shadow-lg transition-all hover:-translate-y-0.5 cursor-pointer animate-fadeIn"
                title={t('នាំចេញបញ្ជីសិស្សជា Excel', 'Export students list to Excel')}
              >
                <DocumentIcon className="h-5 w-5 mr-2" />
                {t('នាំចេញ Excel', 'Export Excel')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* 2. Interactive Year Cards                                          */}
      {/* ------------------------------------------------------------------ */}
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
                  : 'tstd-year-card bg-white hover:bg-gray-50/80 border-gray-200/80 text-gray-800 shadow-xs hover:-translate-y-0.5'
              } ${card.key === 'all' ? 'col-span-2 sm:col-span-1' : ''}`}
            >
              <div className="flex items-start justify-between gap-2 w-full">
                <div
                  className={`p-2.5 rounded-xl border transition-colors ${
                    isSelected
                      ? `${card.iconBgActive} border-white/20`
                      : card.iconBgInactive
                  }`}
                >
                  {card.key === 'all' ? (
                    <UserGroupIcon className="h-5 w-5" />
                  ) : (
                    <AcademicCapIcon className="h-5 w-5" />
                  )}
                </div>

                <div className="text-right">
                  <span
                    className={`text-2xl sm:text-[26px] font-black leading-none tracking-tight ${
                      isSelected ? 'text-white' : 'tstd-text-primary text-gray-900'
                    }`}
                  >
                    {card.count}
                  </span>
                  <span
                    className={`block text-[10px] font-bold mt-0.5 ${
                      isSelected ? 'text-white/80' : 'tstd-text-secondary text-gray-400'
                    }`}
                  >
                    {t('នាក់', 'students')}
                  </span>
                </div>
              </div>

              <div className="mt-4 pt-2 border-t border-current/10 flex items-center justify-between gap-1">
                <div>
                  <h3
                    className={`text-xs sm:text-sm font-extrabold leading-snug ${
                      isSelected ? 'text-white' : 'tstd-text-primary text-gray-800'
                    }`}
                  >
                    {t(card.titleKm, card.titleEn)}
                  </h3>
                  <p
                    className={`text-[10px] font-medium mt-0.5 ${
                      isSelected ? 'text-white/75' : 'tstd-text-secondary text-gray-400'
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

      {/* ------------------------------------------------------------------ */}
      {/* 3. Search, Course Selector & Study Shift Filter                    */}
      {/* ------------------------------------------------------------------ */}
      <div className="tstd-surface-card bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex flex-col xl:flex-row gap-4 items-center justify-between">
        <div className="flex flex-col sm:flex-row items-center gap-3 w-full xl:w-auto flex-1">
          <div className="relative w-full sm:max-w-xs lg:max-w-sm flex-1">
            <MagnifyingGlassIcon className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
            <input
              type="text"
              placeholder={t(
                'ស្វែងរកឈ្មោះសិស្ស, អត្តលេខ, អ៊ីមែល ឬលេខទូរស័ព្ទ...',
                'Search student name, code, email, or phone...'
              )}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="tstd-input w-full pl-11 pr-10 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 bg-gray-50/50 hover:bg-gray-50 focus:bg-white font-medium text-gray-800 transition-all shadow-2xs"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-blue-600 p-2 sm:p-1 rounded-lg transition-colors cursor-pointer"
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            )}
          </div>

          {selectedYear !== 'all' && visibleCoursesForSelectedYear.length > 0 && (
            <div className="relative w-full sm:w-64 lg:w-72 shrink-0 animate-fadeIn">
              <BookOpenIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
              <select
                value={selectedCourse}
                onChange={handleCourseChange}
                className="tstd-input w-full pl-10 pr-9 py-2.5 border border-gray-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white font-medium text-gray-700 appearance-none cursor-pointer shadow-2xs transition-all"
              >
                <option value="">
                  {t('គ្រប់មុខវិជ្ជាទាំងអស់', 'All Courses')}
                </option>
                {visibleCoursesForSelectedYear.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.course_code ? `${course.course_code} - ` : ''}
                    {course.course_name}
                  </option>
                ))}
                <option value="not_enrolled">
                  {t(
                    '⏳ សិស្សមិនទាន់ចុះឈ្មោះមុខវិជ្ជា',
                    '⏳ Not Enrolled in Course'
                  )}
                </option>
              </select>
              <ChevronDownIcon className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
            </div>
          )}
        </div>

        {/* ប៊ូតុងវេនសិក្សាទាំង ៣ */}
        <div className="tstd-shift-tabs flex flex-wrap items-center gap-1.5 bg-gray-100/80 p-1.5 rounded-xl border border-gray-200/60 w-full xl:w-auto justify-center sm:justify-start shrink-0">
          <button
            type="button"
            onClick={() => handleSelectShiftTab('all')}
            className={`flex-1 sm:flex-none justify-center inline-flex items-center gap-2 px-3.5 py-2.5 sm:py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
              !isSpecificShiftSelected
                ? 'bg-blue-600 text-white shadow-xs'
                : 'tstd-shift-btn text-gray-600 hover:text-gray-900 hover:bg-white/60'
            }`}
          >
            <Squares2X2Icon className="h-4 w-4" />
            <span>{t('គ្រប់វេនសិក្សា', 'All Shifts')}</span>
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                !isSpecificShiftSelected
                  ? 'bg-white/20 text-white'
                  : 'tstd-shift-count bg-gray-200/80 text-gray-700'
              }`}
            >
              {shiftCounts.all}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectShiftTab('Monday-Friday')}
            className={`flex-1 sm:flex-none justify-center inline-flex items-center gap-2 px-3.5 py-2.5 sm:py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
              selectedShift === 'Monday-Friday'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'tstd-shift-btn text-gray-600 hover:text-gray-900 hover:bg-white/60'
            }`}
          >
            <CalendarDaysIcon className="h-4 w-4" />
            <span>{t('ចន្ទ-សុក្រ', 'Mon-Fri')}</span>
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                selectedShift === 'Monday-Friday'
                  ? 'bg-white/20 text-white'
                  : 'tstd-shift-count bg-indigo-50 text-indigo-700'
              }`}
            >
              {shiftCounts['Monday-Friday']}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectShiftTab('Saturday-Sunday')}
            className={`flex-1 sm:flex-none justify-center inline-flex items-center gap-2 px-3.5 py-2.5 sm:py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
              selectedShift === 'Saturday-Sunday'
                ? 'bg-amber-500 text-white shadow-xs'
                : 'tstd-shift-btn text-gray-600 hover:text-gray-900 hover:bg-white/60'
            }`}
          >
            <CalendarDaysIcon className="h-4 w-4" />
            <span>{t('សៅរ៍-អាទិត្យ', 'Sat-Sun')}</span>
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                selectedShift === 'Saturday-Sunday'
                  ? 'bg-white/20 text-white'
                  : 'tstd-shift-count bg-amber-50 text-amber-700'
              }`}
            >
              {shiftCounts['Saturday-Sunday']}
            </span>
          </button>
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* 4. Main Table Card                                                 */}
      {/* ------------------------------------------------------------------ */}
      <div className="w-full">
        <div className="tstd-surface-card bg-white rounded-[1.5rem] border border-gray-200 shadow-sm overflow-hidden">
          <div className="tstd-table-bar px-4 py-4 sm:px-6 sm:py-5 border-b border-gray-100 bg-white flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="tstd-text-primary text-base sm:text-[18px] font-extrabold text-gray-900">
                {activeCourseObj
                  ? `${t('បញ្ជីសិស្ស', 'Students List')} - ${activeCourseObj.course_name}`
                  : selectedCourse === 'not_enrolled'
                  ? t(
                      'បញ្ជីសិស្សមិនទាន់ចុះឈ្មោះមុខវិជ្ជារបស់ខ្ញុំ',
                      'Students Not Enrolled in My Courses'
                    )
                  : t('បញ្ជីសិស្សទាំងអស់', 'All Students List')}
              </h2>

              <span className="tstd-badge-blue px-3 py-1 rounded-lg text-xs font-extrabold bg-blue-50 text-blue-700 border border-blue-100">
                {filteredStudents.length} {t('នាក់', 'Students')}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {isSpecificShiftSelected && (
                <button
                  type="button"
                  onClick={() => handleSelectShiftTab('all')}
                  className="tstd-badge-indigo text-xs font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 px-3 py-2.5 sm:py-1.5 rounded-lg transition-all cursor-pointer"
                >
                  {t('បង្ហាញគ្រប់វេនវិញ', 'Show All Shifts')}
                </button>
              )}
              {(selectedYear !== 'all' ||
                selectedCourse !== '' ||
                searchTerm !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedYear('all');
                    setSelectedCourse('');
                    setSelectedShift('all');
                    setSearchTerm('');
                    try {
                      sessionStorage.removeItem(getSelectedYearKey(currentTeacherId));
                      sessionStorage.removeItem(getSelectedCourseKey(currentTeacherId));
                      sessionStorage.removeItem(getSelectedShiftKey(currentTeacherId));
                    } catch {}
                  }}
                  className="tstd-badge-blue text-xs font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-3.5 py-2.5 sm:py-2 rounded-xl transition-all cursor-pointer"
                >
                  {t('សម្អាតតម្រងស្វែងរក', 'Reset Filters')}
                </button>
              )}
            </div>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full border-collapse">
              <thead className="tstd-table-head bg-gray-50 border-b border-gray-100">
                <tr>
                  <th className="px-4 py-4 text-center text-[11px] font-bold text-gray-500 uppercase tracking-wider w-14 whitespace-nowrap">
                    {t('ល.រ', 'No')}
                  </th>
                  <th className="tstd-sticky-cell sticky left-0 z-20 bg-gray-50 px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                    {t('សិស្ស', 'Student')}
                  </th>
                  <th className="px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                    {t('អត្តលេខ', 'Code')}
                  </th>
                  <th className="px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                    {t('កម្រិតសិក្សា', 'Degree Level')}
                  </th>
                  <th className="px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                    {t('អ៊ីមែល / ទូរស័ព្ទ', 'Email / Phone')}
                  </th>
                  <th className="px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                    {t('ដេប៉ាតឺម៉ង់', 'Department')}
                  </th>
                  {!isSpecificShiftSelected && (
                    <th className="px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                      {t('វេនសិក្សា', 'Shift')}
                    </th>
                  )}
                  <th className="tstd-sticky-cell sticky right-0 z-20 bg-gray-50 px-6 py-4 text-center text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                    {t('ស្ថានភាព', 'Status')}
                  </th>
                </tr>
              </thead>
              <tbody className="tstd-table-body bg-white">
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isSpecificShiftSelected ? '7' : '8'}
                      className="px-6 py-16 text-center text-gray-500"
                    >
                      <div className="flex flex-col items-center">
                        <UserGroupIcon className="h-16 w-16 text-gray-300 mb-4" />
                        <p className="tstd-text-primary font-extrabold text-gray-800 text-base">
                          {emptyMessage}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredStudents.map((student, idx) => {
                    const initials = `${student.first_name?.charAt(0) || ''}${
                      student.last_name?.charAt(0) || ''
                    }`.toUpperCase();
                    const isFemale = isFemaleGender(student.gender);
                    const isActive =
                      (student.user?.status || student.status || 'active') ===
                      'active';
                    const isWeekend =
                      normalizeShiftKey(student.study_shift) ===
                      'Saturday-Sunday';
                    const extraDeptNames =
                      getStudentExtraDepartmentNames(student);
                    const isEnrolledWithMe =
                      hasStudentEnrolledAnyTeacherCourse(
                        student,
                        courses,
                        courseMap
                      );

                    const avatarMap = getAvatarMapSync();
                    const rawAvatar =
                      student.profile_image ||
                      student.user?.profile_image ||
                      avatarMap[student.id] ||
                      avatarMap[student.user_id];
                    const avatarUrl = getProfileImageUrl(rawAvatar);
                    const avatarKey = `tstd_${student.id}`;
                    const hasAvatar = Boolean(
                      avatarUrl && !failedAvatars[avatarKey]
                    );

                    return (
                      <tr
                        key={student.id}
                        className="tstd-table-row hover:bg-blue-50/30 transition-colors"
                      >
                        <td className="tstd-text-secondary px-4 py-4 whitespace-nowrap text-center text-sm font-bold text-gray-500">
                          {idx + 1}
                        </td>
                        <td className="tstd-sticky-cell sticky left-0 z-10 bg-white px-6 py-4 whitespace-nowrap">
                          <div className="flex items-center gap-3.5">
                            <div className="tstd-avatar h-10 w-10 rounded-full bg-indigo-500 text-white flex items-center justify-center font-extrabold text-sm shadow-sm shrink-0 overflow-hidden">
                              {hasAvatar ? (
                                <img
                                  src={avatarUrl}
                                  alt={`${student.first_name || ''} ${student.last_name || ''}`}
                                  loading={idx < 15 ? 'eager' : 'lazy'}
                                  decoding="async"
                                  className="h-full w-full object-cover rounded-full"
                                  onError={() =>
                                    setFailedAvatars((prev) => ({
                                      ...prev,
                                      [avatarKey]: true,
                                    }))
                                  }
                                />
                              ) : (
                                <span>{initials || 'ST'}</span>
                              )}
                            </div>
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="tstd-text-primary text-sm font-extrabold text-gray-900">
                                  {student.first_name} {student.last_name}
                                </span>
                                {/* ✅ បង្ហាញស្លាកតែចំពោះសិស្សណាដែលមិនទាន់បានចុះឈ្មោះមុខវិជ្ជារបស់គ្រូដែល Login ប៉ុណ្ណោះ */}
                                {!isEnrolledWithMe && (
                                  <span
                                    className="tstd-badge-unassigned inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-50/90 text-amber-700 border border-dashed border-amber-300"
                                    title={t(
                                      'សិស្សនេះស្ថិតក្នុងដេប៉ាតឺម៉ង់របស់អ្នក តែមិនទាន់បានចុះឈ្មោះក្នុងមុខវិជ្ជាដែលអ្នកបង្រៀននៅឡើយទេ',
                                      'This student is in your department but has not enrolled in your courses yet'
                                    )}
                                  >
                                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500"></span>
                                    {t(
                                      'មិនទាន់ចុះឈ្មោះមុខវិជ្ជា',
                                      'Not enrolled in course'
                                    )}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 mt-1">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                                    isFemale
                                      ? 'tstd-badge-rose bg-rose-50 text-rose-600 border-rose-200'
                                      : 'tstd-badge-blue bg-blue-50 text-blue-600 border-blue-200'
                                  }`}
                                >
                                  {getGenderLabel(student.gender)}
                                </span>
                                <span className="tstd-text-secondary text-xs text-gray-400 font-bold">
                                  &bull;
                                </span>
                                <span className="tstd-text-secondary text-xs font-medium text-gray-500">
                                  {student.batch_year ||
                                    t('មិនទាន់កំណត់ឆ្នាំ', 'No Year')}
                                </span>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className="tstd-code-pill text-xs font-bold text-gray-700 bg-gray-50 px-2.5 py-1 rounded-md border border-gray-200">
                            {student.student_code || '—'}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className="tstd-badge-emerald inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-100">
                            {getDegreeLevelLabel(student.degree_level)}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <div className="tstd-text-secondary text-sm text-gray-600 font-medium font-mono tracking-tight">
                            {student.email ? maskEmailAddress(student.email) : '—'}
                          </div>
                          {student.phone && (
                            <div className="tstd-text-secondary text-xs text-gray-400 font-medium mt-0.5">
                              {student.phone}
                            </div>
                          )}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <div className="tstd-text-secondary text-sm text-gray-600 font-medium">
                            {student.department?.department_name ||
                              student.department?.name ||
                              '—'}
                          </div>
                          {extraDeptNames.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {extraDeptNames.map((dName, dIdx) => (
                                <span
                                  key={dIdx}
                                  className="tstd-badge-indigo inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-indigo-50 text-indigo-600 border border-indigo-200"
                                >
                                  + {dName}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        {!isSpecificShiftSelected && (
                          <td className="px-6 py-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-extrabold border ${
                                isWeekend
                                  ? 'tstd-badge-amber bg-amber-50 text-amber-700 border-amber-200'
                                  : 'tstd-badge-indigo bg-indigo-50 text-indigo-700 border-indigo-100'
                              }`}
                            >
                              {getStudyShiftLabel(student.study_shift)}
                            </span>
                          </td>
                        )}
                        <td className="tstd-sticky-cell sticky right-0 z-10 bg-white px-6 py-4 whitespace-nowrap text-center">
                          <span
                            className={`px-3 py-1 text-[11px] font-extrabold rounded-lg shadow-2xs border ${
                              isActive
                                ? 'tstd-badge-emerald bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'tstd-badge-rose bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {isActive
                              ? t('សកម្ម', 'Active')
                              : t('អសកម្ម', 'Inactive')}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* ================================================================ */}
          {/* 📱 Phone (< md): បង្ហាញជាកាតទំនើបជំនួសតារាង                        */}
          {/* ================================================================ */}
          <div className="md:hidden px-3 py-3 space-y-3">
            {filteredStudents.length === 0 ? (
              <div className="flex flex-col items-center text-center px-4 py-12">
                <UserGroupIcon className="h-14 w-14 text-gray-300 mb-3" />
                <p className="tstd-text-primary font-extrabold text-gray-800 text-sm leading-relaxed">
                  {emptyMessage}
                </p>
              </div>
            ) : (
              filteredStudents.map((student, idx) => {
                const initials = `${student.first_name?.charAt(0) || ''}${
                  student.last_name?.charAt(0) || ''
                }`.toUpperCase();
                const isFemale = isFemaleGender(student.gender);
                const isActive =
                  (student.user?.status || student.status || 'active') === 'active';
                const isWeekend =
                  normalizeShiftKey(student.study_shift) === 'Saturday-Sunday';
                const extraDeptNames = getStudentExtraDepartmentNames(student);
                const isEnrolledWithMe = hasStudentEnrolledAnyTeacherCourse(
                  student,
                  courses,
                  courseMap
                );
                const avatarMap = getAvatarMapSync();
                const rawAvatar =
                  student.profile_image ||
                  student.user?.profile_image ||
                  avatarMap[student.id] ||
                  avatarMap[student.user_id];
                const avatarUrl = getProfileImageUrl(rawAvatar);
                const avatarKey = `tstd_${student.id}`;
                const hasAvatar = Boolean(avatarUrl && !failedAvatars[avatarKey]);

                return (
                  <div
                    key={student.id}
                    className="tstd-mobile-card rounded-2xl border border-gray-200 bg-white p-4 shadow-xs"
                  >
                    <div className="flex items-start gap-3">
                      <div className="tstd-avatar h-12 w-12 rounded-full bg-indigo-500 text-white flex items-center justify-center font-extrabold text-sm shadow-sm shrink-0 overflow-hidden">
                        {hasAvatar ? (
                          <img
                            src={avatarUrl}
                            alt={`${student.first_name || ''} ${student.last_name || ''}`}
                            loading={idx < 8 ? 'eager' : 'lazy'}
                            decoding="async"
                            className="h-full w-full object-cover rounded-full"
                            onError={() =>
                              setFailedAvatars((prev) => ({
                                ...prev,
                                [avatarKey]: true,
                              }))
                            }
                          />
                        ) : (
                          <span>{initials || 'ST'}</span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="tstd-text-primary text-sm font-extrabold text-gray-900 break-words leading-snug">
                          {student.first_name} {student.last_name}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                              isFemale
                                ? 'tstd-badge-rose bg-rose-50 text-rose-600 border-rose-200'
                                : 'tstd-badge-blue bg-blue-50 text-blue-600 border-blue-200'
                            }`}
                          >
                            {getGenderLabel(student.gender)}
                          </span>
                          <span className="tstd-text-secondary text-xs font-medium text-gray-500">
                            {student.batch_year || t('មិនទាន់កំណត់ឆ្នាំ', 'No Year')}
                          </span>
                          <span className="tstd-code-pill text-[11px] font-bold text-gray-700 bg-gray-50 px-2 py-0.5 rounded-md border border-gray-200">
                            {student.student_code || '—'}
                          </span>
                        </div>
                      </div>

                      <span
                        className={`shrink-0 px-2.5 py-1 text-[10px] font-extrabold rounded-lg border ${
                          isActive
                            ? 'tstd-badge-emerald bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'tstd-badge-rose bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {isActive ? t('សកម្ម', 'Active') : t('អសកម្ម', 'Inactive')}
                      </span>
                    </div>

                    {!isEnrolledWithMe && (
                      <div className="mt-3">
                        <span className="tstd-badge-unassigned inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-50/90 text-amber-700 border border-dashed border-amber-300">
                          <span className="h-1.5 w-1.5 rounded-full bg-amber-500"></span>
                          {t('មិនទាន់ចុះឈ្មោះមុខវិជ្ជា', 'Not enrolled in course')}
                        </span>
                      </div>
                    )}

                    <div className="tstd-mobile-divider mt-3 pt-3 border-t border-gray-100 grid grid-cols-2 gap-x-3 gap-y-3">
                      <div className="min-w-0">
                        <p className="tstd-text-secondary text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          {t('កម្រិតសិក្សា', 'Degree Level')}
                        </p>
                        <span className="tstd-badge-emerald mt-1 inline-flex items-center px-2 py-0.5 rounded-lg text-xs font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-100">
                          {getDegreeLevelLabel(student.degree_level)}
                        </span>
                      </div>

                      {!isSpecificShiftSelected && (
                        <div className="min-w-0">
                          <p className="tstd-text-secondary text-[10px] font-bold uppercase tracking-wider text-gray-400">
                            {t('វេនសិក្សា', 'Shift')}
                          </p>
                          <span
                            className={`mt-1 inline-flex items-center px-2 py-0.5 rounded-lg text-xs font-extrabold border ${
                              isWeekend
                                ? 'tstd-badge-amber bg-amber-50 text-amber-700 border-amber-200'
                                : 'tstd-badge-indigo bg-indigo-50 text-indigo-700 border-indigo-100'
                            }`}
                          >
                            {getStudyShiftLabel(student.study_shift)}
                          </span>
                        </div>
                      )}

                      <div className="col-span-2 min-w-0">
                        <p className="tstd-text-secondary text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          {t('អ៊ីមែល / ទូរស័ព្ទ', 'Email / Phone')}
                        </p>
                        <p className="tstd-text-secondary text-sm text-gray-600 font-medium font-mono break-all mt-0.5">
                          {student.email ? maskEmailAddress(student.email) : '—'}
                        </p>
                        {student.phone && (
                          <p className="tstd-text-secondary text-xs text-gray-400 font-medium mt-0.5">
                            {student.phone}
                          </p>
                        )}
                      </div>

                      <div className="col-span-2 min-w-0">
                        <p className="tstd-text-secondary text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          {t('ដេប៉ាតឺម៉ង់', 'Department')}
                        </p>
                        <p className="tstd-text-secondary text-sm text-gray-600 font-medium mt-0.5">
                          {student.department?.department_name ||
                            student.department?.name ||
                            '—'}
                        </p>
                        {extraDeptNames.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {extraDeptNames.map((dName, dIdx) => (
                              <span
                                key={dIdx}
                                className="tstd-badge-indigo inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-indigo-50 text-indigo-600 border border-indigo-200"
                              >
                                + {dName}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* 📌 ផ្នែកទី៦៖ CSS សម្រាប់កំណត់ពណ៌ទម្រង់យប់ (Dark Mode Styling)          */}
      {/* ==================================================================== */}
      <style>{`
        .tstd-table-row + .tstd-table-row > td {
          border-top: 1px solid #f1f5f9;
        }
        html.dark .tstd-page-bg {
          background-color: transparent !important;
        }
        html.dark .tstd-surface-card,
        html.dark .tstd-table-bar,
        html.dark .tstd-year-card {
          background-color: #1e293b !important;
          border-color: #334155 !important;
        }
        html.dark .tstd-year-card:hover {
          background-color: #263449 !important;
        }
        html.dark .tstd-text-primary {
          color: #f8fafc !important;
        }
        html.dark .tstd-text-secondary {
          color: #94a3b8 !important;
        }
        html.dark .tstd-shift-tabs {
          background-color: #0f172a !important;
          border-color: #334155 !important;
        }
        html.dark .tstd-shift-btn {
          color: #94a3b8 !important;
        }
        html.dark .tstd-shift-btn:hover {
          background-color: #1e293b !important;
          color: #f8fafc !important;
        }
        html.dark .tstd-shift-count {
          background-color: #1e293b !important;
          color: #cbd5e1 !important;
        }
        html.dark .tstd-input {
          background-color: #0f172a !important;
          border-color: #334155 !important;
          color: #f8fafc !important;
        }
        html.dark .tstd-input::placeholder {
          color: #64748b !important;
        }
        html.dark .tstd-table-head {
          background-color: #0f172a !important;
          border-color: rgba(51, 65, 85, 0.7) !important;
        }
        html.dark .tstd-table-head th {
          color: #94a3b8 !important;
          border-color: rgba(51, 65, 85, 0.7) !important;
        }
        html.dark .tstd-table-body {
          background-color: #1e293b !important;
        }
        html.dark .tstd-table-row + .tstd-table-row > td {
          border-top: 1px solid rgba(51, 65, 85, 0.55) !important;
        }
        html.dark .tstd-table-row:hover {
          background-color: rgba(59, 130, 246, 0.08) !important;
        }
        html.dark .tstd-code-pill {
          background-color: #0f172a !important;
          border-color: #334155 !important;
          color: #cbd5e1 !important;
        }
        html.dark .tstd-badge-blue {
          background-color: rgba(59, 130, 246, 0.15) !important;
          color: #60a5fa !important;
          border-color: rgba(59, 130, 246, 0.3) !important;
        }
        html.dark .tstd-badge-indigo {
          background-color: rgba(99, 102, 241, 0.15) !important;
          color: #818cf8 !important;
          border-color: rgba(99, 102, 241, 0.3) !important;
        }
        html.dark .tstd-badge-amber,
        html.dark .tstd-badge-unassigned {
          background-color: rgba(245, 158, 11, 0.15) !important;
          color: #fbbf24 !important;
          border-color: rgba(245, 158, 11, 0.35) !important;
        }
        html.dark .tstd-badge-emerald {
          background-color: rgba(16, 185, 129, 0.15) !important;
          color: #34d399 !important;
          border-color: rgba(16, 185, 129, 0.3) !important;
        }
        html.dark .tstd-badge-rose {
          background-color: rgba(244, 63, 94, 0.15) !important;
          color: #fb7185 !important;
          border-color: rgba(244, 63, 94, 0.3) !important;
        }
        html.dark .tstd-sticky-cell {
          background-color: #1e293b !important;
        }
        html.dark .tstd-table-head .tstd-sticky-cell {
          background-color: #0f172a !important;
        }
        html.dark .tstd-mobile-card {
          background-color: #0f172a !important;
          border-color: #334155 !important;
        }
        html.dark .tstd-mobile-divider {
          border-color: rgba(51, 65, 85, 0.7) !important;
        }
      `}</style>
    </div>
  );
};

export default TeacherManageStudents;