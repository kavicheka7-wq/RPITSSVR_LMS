// src/components/admin/ManageCourses.jsx
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import api from '../../services/api';
import { getCachedDepartments, clearCoursesCache } from '../../services/metadataService';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  PencilSquareIcon,
  TrashIcon,
  PlusIcon,
  BookOpenIcon,
  XMarkIcon,
  MagnifyingGlassIcon,
  ExclamationTriangleIcon,
  AcademicCapIcon,
  Squares2X2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DocumentIcon,
  DocumentTextIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  ArrowPathIcon,
  BuildingLibraryIcon,
  UserIcon,
} from '@heroicons/react/24/outline';

// ============================================================================
// 📌 ផ្នែកទី ១៖ ប្រព័ន្ធផ្ទុកទិន្នន័យល្បឿនលឿន (Unified 0ms Cache v15)
// ============================================================================
const CACHE_KEY_SHARED_COURSES = 'cached_admin_courses_list_v15';
const CACHE_KEY_SHARED_META = 'cached_admin_courses_meta_v15';
const CACHE_KEY_SHARED_DEPTS = 'cached_admin_departments_list_v15';
const CACHE_KEY_SHARED_TEACHERS = 'cached_admin_teachers_list_v15';

const getCoursesCacheKey = (uid) => `cached_admin_courses_list_v15_${uid}`;
const getCoursesMetaCacheKey = (uid) => `cached_admin_courses_meta_v15_${uid}`;
const getDeptsCacheKey = (uid) => `cached_admin_departments_list_v15_${uid}`;
const getTeachersCacheKey = (uid) => `cached_admin_teachers_list_v15_${uid}`;

// ✅ អនុគមន៍រត់ការងារធ្ងន់ៗនៅពេល Browser ទំនេរ ដើម្បីកុំឱ្យទាក់អេក្រង់
const runWhenIdle = (fn, fallbackDelay = 300) => {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(fn, { timeout: 1500 });
  } else {
    setTimeout(fn, fallbackDelay);
  }
};

// ✅ សម្អាត Cache ចាស់ៗពីជំនាន់មុនដែលធ្លាប់ជាប់មុខវិជ្ជាតែ ១ ចោលតែម្ដង
let legacyCoursesCacheCleaned = false;
const cleanupStaleLegacyCourseCachesOnce = () => {
  if (legacyCoursesCacheCleaned) return;
  legacyCoursesCacheCleaned = true;
  const staleKeys = [
    'cached_admin_courses_list',
    'cached_admin_courses_page1',
    'cached_admin_courses_meta',
    'cached_admin_courses_list_v8_default_admin',
    'cached_admin_courses_meta_v8_default_admin',
  ];
  staleKeys.forEach((k) => {
    try {
      sessionStorage.removeItem(k);
      localStorage.removeItem(k);
    } catch {}
  });
};

// ✅ Global Memory Cache
const ADMIN_COURSES_MEM_CACHE = {
  uid: null,
  courses: null,
  meta: null,
  departments: null,
  teachers: null,
  lastSyncedAt: 0,
  lastTeachersSyncedAt: 0,
};

const readStorageJson = (key, fallback) => {
  try {
    const raw =
      localStorage.getItem(key) || sessionStorage.getItem(key);
    return raw !== null ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

// ✅ សម្អាតទាំង profile_image និង profile_image_url (Base64 ធំៗ) ចេញមុនពេលរក្សាទុកក្នុង Storage ការពារ QuotaExceededError ១០០%
const stripHeavyImages = (list) => {
  if (!Array.isArray(list)) return [];
  return list.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const copy = { ...item };
    delete copy.profile_image;
    delete copy.profile_image_url;

    if (copy.user && typeof copy.user === 'object') {
      const uCopy = { ...copy.user };
      delete uCopy.profile_image;
      delete uCopy.profile_image_url;
      copy.user = uCopy;
    }
    if (copy.teacher && typeof copy.teacher === 'object') {
      const tCopy = { ...copy.teacher };
      delete tCopy.profile_image;
      delete tCopy.profile_image_url;
      if (tCopy.user && typeof tCopy.user === 'object') {
        const tuCopy = { ...tCopy.user };
        delete tuCopy.profile_image;
        delete tuCopy.profile_image_url;
        tCopy.user = tuCopy;
      }
      copy.teacher = tCopy;
    }
    if (copy.teacher_profile && typeof copy.teacher_profile === 'object') {
      const tpCopy = { ...copy.teacher_profile };
      delete tpCopy.profile_image;
      delete tpCopy.profile_image_url;
      copy.teacher_profile = tpCopy;
    }
    return copy;
  });
};

// ✅ សរសេរ Storage នៅពេល Browser ទំនេរ (Stringify តែ ១ ដងគត់សម្រាប់ Keys ច្រើន)
const safeWriteStorageMulti = (keys, value) => {
  runWhenIdle(() => {
    try {
      const cleanVal = Array.isArray(value) ? stripHeavyImages(value) : value;
      const str = JSON.stringify(cleanVal);
      keys.forEach((key) => {
        try {
          sessionStorage.setItem(key, str);
        } catch {}
        try {
          localStorage.setItem(key, str);
        } catch {}
      });
    } catch {}
  });
};

// ✅ រក្សាទុកបញ្ជីមុខវិជ្ជាទៅគ្រប់ Key ទាំងអស់ដោយមិនប៉ះពាល់ FPS
const persistCoursesToAllCaches = (uid, coursesList, metaObj = null) => {
  const cleanList = stripHeavyImages(coursesList);
  ADMIN_COURSES_MEM_CACHE.uid = uid;
  ADMIN_COURSES_MEM_CACHE.courses = cleanList;

  safeWriteStorageMulti(
    [
      getCoursesCacheKey(uid),
      getCoursesCacheKey('default_admin'),
      CACHE_KEY_SHARED_COURSES,
    ],
    cleanList
  );

  if (metaObj) {
    ADMIN_COURSES_MEM_CACHE.meta = metaObj;
    safeWriteStorageMulti(
      [
        getCoursesMetaCacheKey(uid),
        getCoursesMetaCacheKey('default_admin'),
        CACHE_KEY_SHARED_META,
      ],
      metaObj
    );
  }
};

// ✅ អនុគមន៍ចាប់យកអត្តសញ្ញាណអ្នកគ្រប់គ្រងឱ្យជាក់លាក់តាំងពីវិនាទីដំបូង
const resolveAdminUid = (contextUser) => {
  if (contextUser) {
    const id =
      contextUser.id ||
      contextUser.user_id ||
      contextUser.admin?.id ||
      contextUser.email;
    if (id) return String(id);
  }
  try {
    const raw =
      sessionStorage.getItem('user') ||
      sessionStorage.getItem('auth_user') ||
      localStorage.getItem('user') ||
      localStorage.getItem('auth_user');
    if (raw) {
      const parsed = JSON.parse(raw);
      const u = parsed?.user || parsed?.data || parsed;
      const id = u?.id || u?.user_id || u?.admin?.id || u?.email;
      if (id) return String(id);
    }
  } catch {}
  return 'default_admin';
};

const DEPT_CARD_THEMES = [
  {
    bg: 'bg-emerald-50',
    text: 'text-emerald-600',
    border: 'border-emerald-100',
    darkClass: 'crs-dept-emerald',
  },
  {
    bg: 'bg-indigo-50',
    text: 'text-indigo-600',
    border: 'border-indigo-100',
    darkClass: 'crs-dept-indigo',
  },
  {
    bg: 'bg-amber-50',
    text: 'text-amber-600',
    border: 'border-amber-100',
    darkClass: 'crs-dept-amber',
  },
  {
    bg: 'bg-rose-50',
    text: 'text-rose-600',
    border: 'border-rose-100',
    darkClass: 'crs-dept-rose',
  },
  {
    bg: 'bg-purple-50',
    text: 'text-purple-600',
    border: 'border-purple-100',
    darkClass: 'crs-dept-purple',
  },
  {
    bg: 'bg-cyan-50',
    text: 'text-cyan-600',
    border: 'border-cyan-100',
    darkClass: 'crs-dept-cyan',
  },
];

const isTempCourseId = (id) => String(id ?? '').startsWith('temp_');
const getDepartmentDisplayName = (deptObjOrName) => {
  if (!deptObjOrName) return '—';
  const rawName =
    typeof deptObjOrName === 'string'
      ? deptObjOrName
      : deptObjOrName.department_name || deptObjOrName.name || '';
  return rawName || '—';
};

const getTeacherFullName = (teacher) => {
  if (!teacher) return '';
  return (
    `${teacher.first_name || ''} ${teacher.last_name || ''}`.trim() ||
    teacher.full_name ||
    teacher.name ||
    ''
  );
};

// ✅ កំណត់យក teachers.id សម្រាប់ Dropdown ការពារជាន់ value រវាង teachers.id និង users.id
const resolveDropdownTeacherRecordId = (course, teachersList = []) => {
  if (!course) return '';
  const tp = course.teacher_profile || course.teacher || null;

  if (Array.isArray(teachersList) && teachersList.length > 0) {
    if (tp?.email) {
      const byEmail = teachersList.find(
        (t) =>
          t.email &&
          t.email.toLowerCase() === String(tp.email).toLowerCase()
      );
      if (byEmail) return String(byEmail.id);
    }

    if (tp?.id && tp?.teacher_code !== undefined) {
      const byId = teachersList.find((t) => String(t.id) === String(tp.id));
      if (byId) return String(byId.id);
    }

    const rawTid = course.teacher_id || tp?.user_id || tp?.id;
    if (rawTid) {
      const byUserId = teachersList.find(
        (t) => t.user_id && String(t.user_id) === String(rawTid)
      );
      if (byUserId) return String(byUserId.id);

      const byId = teachersList.find((t) => String(t.id) === String(rawTid));
      if (byId) return String(byId.id);
    }
  }

  return String(tp?.id || course.teacher_id || '');
};

const findTeacherInList = (teachersList = [], rawTid) => {
  if (!rawTid || !Array.isArray(teachersList) || teachersList.length === 0) {
    return null;
  }
  const target = String(rawTid);
  return (
    teachersList.find(
      (tItem) => tItem?.user_id && String(tItem.user_id) === target
    ) ||
    teachersList.find((tItem) => String(tItem?.id) === target) ||
    null
  );
};

// ✅ ផ្គូផ្គងគ្រូបង្រៀនដោយផ្ដល់អាទិភាពលើ user_id មុន teachers.id ការពារជាន់ឈ្មោះគ្រូ
const resolveCourseTeacher = (course, teachersList = []) => {
  if (!course) return null;
  if (
    course.teacher_profile &&
    (course.teacher_profile.first_name ||
      course.teacher_profile.last_name ||
      course.teacher_profile.full_name)
  ) {
    return course.teacher_profile;
  }
  if (
    course.teacher &&
    (course.teacher.first_name ||
      course.teacher.last_name ||
      course.teacher.full_name)
  ) {
    return course.teacher;
  }
  const rawTid =
    course.teacher_id || course.teacher?.user_id || course.teacher?.id;
  const found = findTeacherInList(teachersList, rawTid);
  if (found) return found;

  if (course.teacher_name) {
    return { full_name: course.teacher_name, name: course.teacher_name };
  }
  return null;
};

// ✅ តម្រៀបមុខវិជ្ជាដែលមានឈ្មោះមុន (លេខកូដតូច ឬ ID តូច) ឱ្យនៅខាងលើគេដេញចុះមកក្រោម
const sortCoursesOldestFirst = (list) => {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => {
    const codeA = (a.course_code || '').toString().trim();
    const codeB = (b.course_code || '').toString().trim();
    if (codeA && codeB && codeA !== codeB) {
      return codeA.localeCompare(codeB, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
    }
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });
};

// ✅ អនុគមន៍សម្រាប់បញ្ជូនសារជូនដំណឹងចូលទៅកាន់រូបកណ្ដឹង (NotificationBell) នៅលើ Navbar
const pushLocalNotification = (notif) => {
  try {
    const userObjStr =
      localStorage.getItem('auth_user') || localStorage.getItem('user');
    let uid = 'default';
    let role = 'admin';
    if (userObjStr) {
      const userObj = JSON.parse(userObjStr);
      const u = userObj?.user || userObj?.data || userObj;
      uid = u?.id || u?.user_id || u?.email || 'default';
      if (u?.role) {
        const rName =
          typeof u.role === 'string'
            ? u.role
            : u.role.role_name || u.role.name || 'admin';
        role = rName.toString().toLowerCase();
      }
    }

    const keysToUpdate = Array.from(
      new Set([`lms_notifs_admin_${uid}`, `lms_notifs_${role}_${uid}`])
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

// ============================================================================
// 📌 ផ្នែកទី ២៖ COMPONENT គោលសម្រាប់គ្រប់គ្រងមុខវិជ្ជា (ManageCourses)
// ============================================================================
const ManageCourses = () => {
  cleanupStaleLegacyCourseCachesOnce();

  const { t } = useLanguage();
  const { user } = useAuth();

  const currentAdminId = useMemo(() => resolveAdminUid(user), [user]);

  // ✅ ប្រសិនបើ currentAdminId ប្ដូរពី 'default_admin' ទៅ ID ពិតប្រាកដ មិនត្រូវលុប Memory Cache ចោលទេ!
  if (
    ADMIN_COURSES_MEM_CACHE.uid &&
    ADMIN_COURSES_MEM_CACHE.uid !== currentAdminId &&
    ADMIN_COURSES_MEM_CACHE.uid !== 'default_admin' &&
    currentAdminId !== 'default_admin'
  ) {
    ADMIN_COURSES_MEM_CACHE.courses = null;
    ADMIN_COURSES_MEM_CACHE.meta = null;
    ADMIN_COURSES_MEM_CACHE.departments = null;
    ADMIN_COURSES_MEM_CACHE.teachers = null;
    ADMIN_COURSES_MEM_CACHE.lastSyncedAt = 0;
    ADMIN_COURSES_MEM_CACHE.lastTeachersSyncedAt = 0;
  }
  ADMIN_COURSES_MEM_CACHE.uid = currentAdminId;

  // ✅ ១. អានទិន្នន័យពី Cache ថ្មីមកបង្ហាញភ្លាមៗក្នុង 0 វិនាទី
  const [courses, setCourses] = useState(() => {
    if (
      Array.isArray(ADMIN_COURSES_MEM_CACHE.courses) &&
      ADMIN_COURSES_MEM_CACHE.courses.length > 0
    ) {
      return ADMIN_COURSES_MEM_CACHE.courses;
    }
    const cached =
      readStorageJson(getCoursesCacheKey(currentAdminId), null) ||
      readStorageJson(CACHE_KEY_SHARED_COURSES, null) ||
      readStorageJson(getCoursesCacheKey('default_admin'), []);
    if (Array.isArray(cached) && cached.length > 0) {
      ADMIN_COURSES_MEM_CACHE.courses = cached;
      return cached;
    }
    return [];
  });

  const [departments, setDepartments] = useState(() => {
    if (
      Array.isArray(ADMIN_COURSES_MEM_CACHE.departments) &&
      ADMIN_COURSES_MEM_CACHE.departments.length > 0
    ) {
      return ADMIN_COURSES_MEM_CACHE.departments;
    }
    const cached =
      readStorageJson(getDeptsCacheKey(currentAdminId), null) ||
      readStorageJson(CACHE_KEY_SHARED_DEPTS, []);
    if (Array.isArray(cached) && cached.length > 0) {
      ADMIN_COURSES_MEM_CACHE.departments = cached;
      return cached;
    }
    return [];
  });

  const [teachers, setTeachers] = useState(() => {
    if (
      Array.isArray(ADMIN_COURSES_MEM_CACHE.teachers) &&
      ADMIN_COURSES_MEM_CACHE.teachers.length > 0
    ) {
      return ADMIN_COURSES_MEM_CACHE.teachers;
    }
    const cached =
      readStorageJson(getTeachersCacheKey(currentAdminId), null) ||
      readStorageJson(CACHE_KEY_SHARED_TEACHERS, []);
    if (Array.isArray(cached) && cached.length > 0) {
      ADMIN_COURSES_MEM_CACHE.teachers = cached;
      return cached;
    }
    return [];
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [formError, setFormError] = useState('');
  const [importError, setImportError] = useState('');

  const [selectedDepartment, setSelectedDepartment] = useState('all');
  const cardsScrollRef = useRef(null);
  const [isDraggingCards, setIsDraggingCards] = useState(false);
  const dragStartXRef = useRef(0);
  const scrollLeftStartRef = useRef(0);
  const hasDraggedRef = useRef(false);
  const prevCountsRef = useRef({ all: 0 });
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const [showModal, setShowModal] = useState(false);
  const [editingCourse, setEditingCourse] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const abortControllerRef = useRef(null);

  const [page, setPage] = useState(1);
  const [perPage] = useState(200);
  const [meta, setMeta] = useState(() => {
    if (ADMIN_COURSES_MEM_CACHE.meta) return ADMIN_COURSES_MEM_CACHE.meta;
    const cached =
      readStorageJson(getCoursesMetaCacheKey(currentAdminId), null) ||
      readStorageJson(CACHE_KEY_SHARED_META, null);
    if (cached) {
      ADMIN_COURSES_MEM_CACHE.meta = cached;
      return cached;
    }
    return {
      current_page: 1,
      last_page: 1,
      total: courses.length,
      per_page: 200,
    };
  });

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [courseToDelete, setCourseToDelete] = useState(null);
  const [deleteNotice, setDeleteNotice] = useState('');

  const [showImportModal, setShowImportModal] = useState(false);
  const [importPreview, setImportPreview] = useState([]);
  const [isImporting, setIsImporting] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState('');

  const [formData, setFormData] = useState({
    course_code: '',
    course_name: '',
    credit: '',
    description: '',
    department_id: '',
    teacher_id: '',
  });

  // ============================================================================
  // 📌 ផ្នែកទី ៣៖ ការគណនាចំនួនមុខវិជ្ជាតាមដេប៉ាតឺម៉ង់ និងការច្រោះទិន្នន័យ
  // ============================================================================
  const departmentCounts = useMemo(() => {
    if (debouncedSearch.trim() !== '') {
      return prevCountsRef.current;
    }

    const list = Array.isArray(courses) ? courses : [];
    const counts = { all: list.length };
    departments.forEach((dept) => {
      counts[dept.id] = 0;
    });
    list.forEach((course) => {
      const deptId = course.department_id || course.department?.id;
      if (deptId !== undefined && deptId !== null) {
        counts[deptId] = (counts[deptId] || 0) + 1;
      }
    });

    prevCountsRef.current = counts;
    return counts;
  }, [courses, departments, debouncedSearch]);

  const displayedCourses = useMemo(() => {
    const filteredByDept =
      selectedDepartment === 'all'
        ? courses || []
        : (courses || []).filter(
            (course) =>
              String(course.department_id || course.department?.id) ===
              String(selectedDepartment)
          );

    if (!searchTerm.trim()) return filteredByDept;
    const q = searchTerm.toLowerCase().trim();
    return filteredByDept.filter((course) => {
      const courseName = course.course_name?.toLowerCase() || '';
      const courseCode = course.course_code?.toLowerCase() || '';
      const matchedDeptObj =
        course.department ||
        departments.find((d) => String(d.id) === String(course.department_id));
      const deptName = getDepartmentDisplayName(matchedDeptObj).toLowerCase();
      const matchedTeacher = resolveCourseTeacher(course, teachers);
      const teacherName = matchedTeacher
        ? getTeacherFullName(matchedTeacher).toLowerCase()
        : '';

      return (
        courseName.includes(q) ||
        courseCode.includes(q) ||
        deptName.includes(q) ||
        teacherName.includes(q)
      );
    });
  }, [courses, departments, teachers, selectedDepartment, searchTerm]);

  const activeDepartmentObj = useMemo(() => {
    if (selectedDepartment === 'all') return null;
    return (
      departments.find((d) => String(d.id) === String(selectedDepartment)) ||
      null
    );
  }, [selectedDepartment, departments]);

  const availableTeachersForModal = useMemo(() => {
    if (!formData.department_id) return teachers;
    const deptTeachers = teachers.filter(
      (tItem) =>
        String(tItem.department_id || tItem.department?.id) ===
          String(formData.department_id) ||
        (formData.teacher_id &&
          String(tItem.id) === String(formData.teacher_id))
    );
    return deptTeachers.length > 0 ? deptTeachers : teachers;
  }, [teachers, formData.department_id, formData.teacher_id]);

  const paginationPages = useMemo(() => {
    const current = Number(meta.current_page || 1);
    const last = Number(meta.last_page || 1);
    const maxButtons = 5;
    let startPage = Math.max(1, current - Math.floor(maxButtons / 2));
    let endPage = Math.min(last, startPage + maxButtons - 1);
    if (endPage - startPage + 1 < maxButtons) {
      startPage = Math.max(1, endPage - maxButtons + 1);
    }
    const pages = [];
    for (let p = startPage; p <= endPage; p++) {
      pages.push(p);
    }
    return pages;
  }, [meta.current_page, meta.last_page]);

  // ============================================================================
  // 📌 ផ្នែកទី ៤៖ មុខងារត្រួតពិនិត្យប៊ូតុងព្រួញអូសឆ្វេង-ស្ដាំលើកាតដេប៉ាតឺម៉ង់
  // ============================================================================
  const checkCardsScroll = useCallback(() => {
    const el = cardsScrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    checkCardsScroll();
    window.addEventListener('resize', checkCardsScroll);
    return () => window.removeEventListener('resize', checkCardsScroll);
  }, [departments, checkCardsScroll]);

  const scrollDepartmentCards = (direction) => {
    if (!cardsScrollRef.current) return;
    const scrollAmount = 480;
    cardsScrollRef.current.scrollBy({
      left: direction === 'left' ? -scrollAmount : scrollAmount,
      behavior: 'smooth',
    });
  };

  const handleCardsMouseDown = (e) => {
    if (!cardsScrollRef.current) return;
    setIsDraggingCards(true);
    hasDraggedRef.current = false;
    dragStartXRef.current = e.pageX - cardsScrollRef.current.offsetLeft;
    scrollLeftStartRef.current = cardsScrollRef.current.scrollLeft;
  };

  const handleCardsMouseMove = (e) => {
    if (!isDraggingCards || !cardsScrollRef.current) return;
    e.preventDefault();
    const x = e.pageX - cardsScrollRef.current.offsetLeft;
    const walk = (x - dragStartXRef.current) * 1.4;
    if (Math.abs(walk) > 6) hasDraggedRef.current = true;
    cardsScrollRef.current.scrollLeft = scrollLeftStartRef.current - walk;
    checkCardsScroll();
  };

  const handleCardsMouseUpOrLeave = () => {
    setIsDraggingCards(false);
    checkCardsScroll();
  };

  const handleSelectDepartmentCard = (deptId) => {
    if (hasDraggedRef.current) return;
    setSelectedDepartment(deptId);
    setPage(1);
  };

  // ============================================================================
  // 📌 ផ្នែកទី ៥៖ ការទាញទិន្នន័យពី BACKEND API ដោយមិនរាំងស្ទះ UI (30s Cache TTL)
  // ============================================================================
  useEffect(() => {
    if (!searchTerm.trim()) {
      setDebouncedSearch('');
      setPage(1);
      if (Array.isArray(ADMIN_COURSES_MEM_CACHE.courses)) {
        setCourses(ADMIN_COURSES_MEM_CACHE.courses);
        if (ADMIN_COURSES_MEM_CACHE.meta) {
          setMeta(ADMIN_COURSES_MEM_CACHE.meta);
        }
      }
      return;
    }

    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm.trim());
      setPage(1);
    }, 150);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const fetchDepartments = useCallback(async () => {
    try {
      const data = await getCachedDepartments();
      if (Array.isArray(data)) {
        setDepartments(data);
        ADMIN_COURSES_MEM_CACHE.departments = data;
        safeWriteStorageMulti(
          [getDeptsCacheKey(currentAdminId), CACHE_KEY_SHARED_DEPTS],
          data
        );
      }
    } catch (error) {
      console.error('Error fetching departments:', error);
    }
  }, [currentAdminId]);

  const fetchTeachers = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (
        !force &&
        Array.isArray(ADMIN_COURSES_MEM_CACHE.teachers) &&
        ADMIN_COURSES_MEM_CACHE.teachers.length > 0 &&
        now - ADMIN_COURSES_MEM_CACHE.lastTeachersSyncedAt < 60000
      ) {
        return;
      }

      try {
        const response = await api.get('/admin/teachers', {
          params: { per_page: 200 },
        });
        const teachersData =
          response.data?.data?.data ||
          response.data?.data ||
          response.data ||
          [];
        if (Array.isArray(teachersData)) {
          const lightTeachers = stripHeavyImages(teachersData);
          setTeachers(lightTeachers);
          ADMIN_COURSES_MEM_CACHE.teachers = lightTeachers;
          ADMIN_COURSES_MEM_CACHE.lastTeachersSyncedAt = Date.now();
          safeWriteStorageMulti(
            [getTeachersCacheKey(currentAdminId), CACHE_KEY_SHARED_TEACHERS],
            lightTeachers
          );
        }
      } catch (error) {
        console.error('Error fetching teachers:', error);
      }
    },
    [currentAdminId]
  );

  useEffect(() => {
    fetchDepartments();
    const tTimer = setTimeout(() => fetchTeachers(false), 350);
    return () => clearTimeout(tTimer);
  }, [fetchDepartments, fetchTeachers]);

  const fetchCourses = useCallback(
    async (forceRefresh = false) => {
      if (page === 1 && !debouncedSearch && !forceRefresh) {
        const cachedList =
          ADMIN_COURSES_MEM_CACHE.courses ||
          readStorageJson(getCoursesCacheKey(currentAdminId), null) ||
          readStorageJson(CACHE_KEY_SHARED_COURSES, null);

        if (Array.isArray(cachedList) && cachedList.length > 0) {
          setCourses(cachedList);
          ADMIN_COURSES_MEM_CACHE.courses = cachedList;
        }
        const now = Date.now();
        // ✅ ដំឡើង Cache TTL ពី 10s មក 30s ដើម្បីកាត់បន្ថយបន្ទុក Hosting
        if (
          Array.isArray(ADMIN_COURSES_MEM_CACHE.courses) &&
          ADMIN_COURSES_MEM_CACHE.courses.length > 0 &&
          now - ADMIN_COURSES_MEM_CACHE.lastSyncedAt < 30000
        ) {
          return;
        }
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const response = await api.get('/admin/courses', {
          params: {
            page,
            per_page: perPage,
            search: debouncedSearch,
          },
          signal: controller.signal,
        });
        const data = response.data?.data ?? response.data ?? [];

        let fetchedCourses = [];
        let newMeta = {
          current_page: 1,
          last_page: 1,
          total: 0,
          per_page: perPage,
        };

        if (data && data.data && Array.isArray(data.data)) {
          fetchedCourses = data.data;
          newMeta = {
            current_page: data.current_page || 1,
            last_page: data.last_page || 1,
            total: data.total ?? data.data.length,
            per_page: data.per_page || perPage,
          };
        } else if (Array.isArray(data)) {
          fetchedCourses = data;
          newMeta = {
            current_page: response.data?.meta?.current_page || 1,
            last_page: response.data?.meta?.last_page || 1,
            total: response.data?.meta?.total ?? data.length,
            per_page: response.data?.meta?.per_page || data.length || perPage,
          };
        }

        const lightCourses = stripHeavyImages(fetchedCourses);
        setCourses(lightCourses);
        setMeta(newMeta);

        if (page === 1 && !debouncedSearch) {
          ADMIN_COURSES_MEM_CACHE.lastSyncedAt = Date.now();
          persistCoursesToAllCaches(currentAdminId, lightCourses, newMeta);
        }
      } catch (error) {
        if (error.name === 'CanceledError' || error.code === 'ERR_CANCELED') {
          return;
        }
        console.error('Error fetching courses:', error);
      }
    },
    [page, perPage, debouncedSearch, currentAdminId]
  );

  useEffect(() => {
    fetchCourses(false);
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [fetchCourses]);

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    if (formError) setFormError('');
    if (name === 'department_id') {
      setFormData((prev) => ({
        ...prev,
        department_id: value,
        teacher_id: '',
      }));
    } else {
      setFormData((prev) => ({ ...prev, [name]: value }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError('');

    const finalDepartmentId =
      formData.department_id ||
      (selectedDepartment !== 'all' ? selectedDepartment : '');
    const payload = {
      ...formData,
      course_code: formData.course_code.trim(),
      course_name: formData.course_name.trim(),
      credit: Number(formData.credit) || 3,
      department_id: finalDepartmentId,
      description: formData.description ? formData.description.trim() : '',
    };

    if (
      !payload.course_name ||
      !payload.course_code ||
      !payload.department_id ||
      !payload.teacher_id
    ) {
      setFormError(
        t(
          'សូមបំពេញព័ត៌មានចាំបាច់ទាំងអស់ឱ្យបានគ្រប់គ្រាន់!',
          'Please fill in all required fields!'
        )
      );
      return;
    }

    // ✅ ឆែកកូដមុខវិជ្ជាស្ទួនភ្លាមៗ (0ms) មុននឹងបិទ Modal
    const normalizedCode = payload.course_code.toLowerCase();
    const isDupLocalCode = courses.some(
      (c) =>
        (c.course_code || '').trim().toLowerCase() === normalizedCode &&
        (!editingCourse || String(c.id) !== String(editingCourse.id))
    );
    if (isDupLocalCode) {
      setFormError(
        t(
          'កូដមុខវិជ្ជានេះមានក្នុងប្រព័ន្ធរួចហើយ!',
          'This course code already exists!'
        )
      );
      return;
    }

    const matchedDept = departments.find(
      (d) => String(d.id) === String(payload.department_id)
    );
    const matchedTeacher =
      teachers.find(
        (tItem) => String(tItem.id) === String(payload.teacher_id)
      ) || findTeacherInList(teachers, payload.teacher_id);

    if (matchedTeacher?.id) {
      payload.teacher_record_id = Number(matchedTeacher.id);
    }

    const formSnapshot = { ...formData };
    const editingSnapshot = editingCourse;

    // ------------------------------------------------------------------
    // ករណីទី ១៖ កែប្រែមុខវិជ្ជា (0ms Instant Edit)
    // ------------------------------------------------------------------
    if (editingSnapshot) {
      const optimisticUpdated = {
        ...editingSnapshot,
        ...payload,
        department: matchedDept || editingSnapshot.department,
        teacher: matchedTeacher || editingSnapshot.teacher,
        teacher_profile: matchedTeacher || editingSnapshot.teacher_profile,
      };

      // ✅ អាប់ដេត UI + បិទ Modal ភ្លាមៗក្នុង 0ms
      setShowModal(false);
      resetForm();

      setCourses((prev) => {
        const newList = stripHeavyImages(
          prev.map((c) =>
            String(c.id) === String(editingSnapshot.id) ? optimisticUpdated : c
          )
        );
        if (page === 1 && !debouncedSearch) {
          ADMIN_COURSES_MEM_CACHE.lastSyncedAt = Date.now();
          persistCoursesToAllCaches(currentAdminId, newList);
        } else if (Array.isArray(ADMIN_COURSES_MEM_CACHE.courses)) {
          const syncedCache = stripHeavyImages(
            ADMIN_COURSES_MEM_CACHE.courses.map((c) =>
              String(c.id) === String(editingSnapshot.id)
                ? optimisticUpdated
                : c
            )
          );
          persistCoursesToAllCaches(currentAdminId, syncedCache);
        }
        return newList;
      });

      // ✅ ផ្ញើ API នៅផ្ទៃខាងក្រោយ
      try {
        const response = await api.put(
          `/admin/courses/${editingSnapshot.id}`,
          payload
        );
        const serverData = response.data?.data || response.data;
        if (serverData && typeof serverData === 'object') {
          const syncedCourse = {
            ...optimisticUpdated,
            ...serverData,
            department:
              serverData.department ||
              matchedDept ||
              editingSnapshot.department,
            teacher:
              serverData.teacher || matchedTeacher || editingSnapshot.teacher,
            teacher_profile:
              serverData.teacher_profile ||
              serverData.teacher ||
              matchedTeacher ||
              editingSnapshot.teacher_profile,
          };
          setCourses((prev) => {
            const syncedList = stripHeavyImages(
              prev.map((c) =>
                String(c.id) === String(editingSnapshot.id) ? syncedCourse : c
              )
            );
            if (page === 1 && !debouncedSearch) {
              ADMIN_COURSES_MEM_CACHE.lastSyncedAt = Date.now();
              persistCoursesToAllCaches(currentAdminId, syncedList);
            }
            return syncedList;
          });
        }

        clearCoursesCache();

        pushLocalNotification({
          titleKm: 'បានកែប្រែមុខវិជ្ជាជោគជ័យ',
          titleEn: 'Course Updated Successfully',
          descKm: `មុខវិជ្ជា «${payload.course_name}» ត្រូវបានធ្វើបច្ចុប្បន្នភាព។`,
          descEn: `Course "${payload.course_name}" has been updated.`,
          category: 'course',
          link: '/courses',
        });
      } catch (error) {
        console.error('Update course error:', error.response?.data || error);
        // ❌ បើ Server បរាជ័យ -> ត្រឡប់ទិន្នន័យដើម និងបើក Modal ប្រាប់ Error វិញ
        setCourses((prev) => {
          const rolledBack = stripHeavyImages(
            prev.map((c) =>
              String(c.id) === String(editingSnapshot.id) ? editingSnapshot : c
            )
          );
          if (page === 1 && !debouncedSearch) {
            persistCoursesToAllCaches(currentAdminId, rolledBack);
          }
          return rolledBack;
        });

        const apiErrors = error.response?.data?.errors;
        const firstValidationMsg = apiErrors
          ? Object.values(apiErrors).flat()[0]
          : null;
        const errMsg =
          firstValidationMsg ||
          error.response?.data?.message ||
          t(
            'មិនអាចកែប្រែទិន្នន័យមុខវិជ្ជាបានទេ (លេខកូដមុខវិជ្ជាអាចស្ទួន)!',
            'Could not update course data (course code may already exist)!'
          );
        setEditingCourse(editingSnapshot);
        setFormData(formSnapshot);
        setFormError(String(errMsg));
        setShowModal(true);
      }
      return;
    }

    // ------------------------------------------------------------------
    // ករណីទី ២៖ បង្កើតមុខវិជ្ជាថ្មី (0ms Instant Create)
    // ------------------------------------------------------------------
    const tempId = `temp_crs_${Date.now()}`;
    const optimisticNewCourse = {
      ...payload,
      id: tempId,
      department: matchedDept || null,
      teacher: matchedTeacher || null,
      teacher_profile: matchedTeacher || null,
    };

    // ✅ បញ្ចូលលើតារាង + បិទ Modal ភ្លាមៗក្នុង 0ms
    setShowModal(false);
    resetForm();

    const nextMeta = { ...meta, total: (meta.total || 0) + 1 };
    setMeta(nextMeta);
    ADMIN_COURSES_MEM_CACHE.meta = nextMeta;

    setCourses((prev) => {
      const newList = stripHeavyImages([optimisticNewCourse, ...prev]).slice(
        0,
        perPage
      );
      if (page === 1 && !debouncedSearch) {
        ADMIN_COURSES_MEM_CACHE.courses = newList;
        ADMIN_COURSES_MEM_CACHE.lastSyncedAt = Date.now();
      }
      return newList;
    });

    // ✅ ផ្ញើ API នៅផ្ទៃខាងក្រោយ រួចប្ដូរ tempId ទៅជា ID ពិតពី Database
    try {
      const response = await api.post('/admin/courses', payload);
      const serverData = response.data?.data || response.data;
      const createdCourse = {
        ...optimisticNewCourse,
        ...(serverData && typeof serverData === 'object' ? serverData : {}),
        department: serverData?.department || matchedDept || null,
        teacher: serverData?.teacher || matchedTeacher || null,
        teacher_profile:
          serverData?.teacher_profile ||
          serverData?.teacher ||
          matchedTeacher ||
          null,
      };

      setCourses((prev) => {
        const syncedList = stripHeavyImages(
          prev.map((c) => (c.id === tempId ? createdCourse : c))
        );
        if (page === 1 && !debouncedSearch) {
          ADMIN_COURSES_MEM_CACHE.lastSyncedAt = Date.now();
          persistCoursesToAllCaches(currentAdminId, syncedList, nextMeta);
        }
        return syncedList;
      });

      clearCoursesCache();

      pushLocalNotification({
        titleKm: 'បានបង្កើតមុខវិជ្ជាថ្មីជោគជ័យ',
        titleEn: 'New Course Created',
        descKm: `មុខវិជ្ជា «${payload.course_name} (${payload.course_code})» ត្រូវបានបង្កើតថ្មី។`,
        descEn: `Course "${payload.course_name} (${payload.course_code})" was created.`,
        category: 'course',
        link: '/courses',
      });
    } catch (error) {
      console.error('Create course error:', error.response?.data || error);
      // ❌ បើ Server បរាជ័យ -> ដកជួរ tempId ចេញ និងបើក Modal ប្រាប់ Error វិញ
      setCourses((prev) => {
        const rolledBack = prev.filter((c) => c.id !== tempId);
        if (page === 1 && !debouncedSearch) {
          ADMIN_COURSES_MEM_CACHE.courses = rolledBack;
        }
        return rolledBack;
      });
      setMeta((prev) => ({
        ...prev,
        total: Math.max(0, (prev.total || 1) - 1),
      }));

      const apiErrors = error.response?.data?.errors;
      const firstValidationMsg = apiErrors
        ? Object.values(apiErrors).flat()[0]
        : null;
      const errMsg =
        firstValidationMsg ||
        error.response?.data?.message ||
        t(
          'មិនអាចរក្សាទុកទិន្នន័យមុខវិជ្ជាបានទេ (លេខកូដមុខវិជ្ជាអាចស្ទួន)!',
          'Could not save course data (course code may already exist)!'
        );
      setEditingCourse(null);
      setFormData(formSnapshot);
      setFormError(String(errMsg));
      setShowModal(true);
    }
  };

  const handleDeleteClick = (course) => {
    if (!course || isTempCourseId(course.id)) return;
    setDeleteNotice('');
    setCourseToDelete(course);
    setShowDeleteModal(true);
  };

  const confirmDelete = async () => {
    if (!courseToDelete || isTempCourseId(courseToDelete.id)) return;

    const targetCourse = courseToDelete;
    const deletedId = targetCourse.id;
    const deletedName = targetCourse.course_name;
    const originalIndex = courses.findIndex(
      (c) => String(c.id) === String(deletedId)
    );

    // ✅ បិទ Modal និងដកមុខវិជ្ជាចេញពីតារាងភ្លាមៗក្នុង 0ms
    setShowDeleteModal(false);
    setCourseToDelete(null);
    setDeleteNotice('');

    const newMeta = {
      ...meta,
      total: Math.max(0, (meta.total || 1) - 1),
    };
    setMeta(newMeta);

    setCourses((prev) => {
      const newList = prev.filter((c) => String(c.id) !== String(deletedId));
      if (page === 1 && !debouncedSearch) {
        ADMIN_COURSES_MEM_CACHE.lastSyncedAt = Date.now();
        persistCoursesToAllCaches(currentAdminId, newList, newMeta);
      } else if (Array.isArray(ADMIN_COURSES_MEM_CACHE.courses)) {
        const syncedCache = ADMIN_COURSES_MEM_CACHE.courses.filter(
          (c) => String(c.id) !== String(deletedId)
        );
        persistCoursesToAllCaches(currentAdminId, syncedCache, newMeta);
      }
      return newList;
    });

    // ✅ លុបលើ Server នៅផ្ទៃខាងក្រោយ
    try {
      await api.delete(`/admin/courses/${deletedId}`);
      clearCoursesCache();

      pushLocalNotification({
        titleKm: 'បានលុបមុខវិជ្ជាចេញពីប្រព័ន្ធ',
        titleEn: 'Course Deleted',
        descKm: `មុខវិជ្ជា «${deletedName}» ត្រូវបានលុបចេញពីប្រព័ន្ធ។`,
        descEn: `Course "${deletedName}" was deleted from the system.`,
        category: 'course',
        link: '/courses',
      });
    } catch (error) {
      console.error('Delete course error:', error.response?.data || error);
      // ❌ បើ Server លុបមិនបាន -> ដាក់មុខវិជ្ជាត្រឡប់ចូលទីតាំងដើមវិញ និងបើក Modal ប្រាប់ Error
      const restoredMeta = { ...newMeta, total: (newMeta.total || 0) + 1 };
      setMeta(restoredMeta);

      setCourses((prev) => {
        if (prev.some((c) => String(c.id) === String(deletedId))) return prev;
        const restored = [...prev];
        const insertAt =
          originalIndex >= 0 && originalIndex <= restored.length
            ? originalIndex
            : 0;
        restored.splice(insertAt, 0, targetCourse);
        if (page === 1 && !debouncedSearch) {
          persistCoursesToAllCaches(currentAdminId, restored, restoredMeta);
        }
        return restored;
      });

      const errMsg =
        error.response?.data?.message ||
        t(
          'មិនអាចលុបមុខវិជ្ជានេះបានទេ សូមពិនិត្យម្ដងទៀត!',
          'Failed to delete this course!'
        );
      setCourseToDelete(targetCourse);
      setDeleteNotice(String(errMsg));
      setShowDeleteModal(true);
    }
  };

  const resetForm = () => {
    setFormData({
      course_code: '',
      course_name: '',
      credit: '',
      description: '',
      department_id:
        selectedDepartment !== 'all' ? String(selectedDepartment) : '',
      teacher_id: '',
    });
    setEditingCourse(null);
    setFormError('');
  };

  const openCreateModal = () => {
    resetForm();
    if (!teachers || teachers.length === 0) {
      fetchTeachers(true);
    }
    setShowModal(true);
  };

  const openEditModal = (course) => {
    if (!course || isTempCourseId(course.id)) return;
    setFormError('');
    setEditingCourse(course);
    if (!teachers || teachers.length === 0) {
      fetchTeachers(true);
    }
    const resolvedDropdownTeacherId = resolveDropdownTeacherRecordId(
      course,
      teachers
    );

    setFormData({
      course_code: course.course_code || '',
      course_name: course.course_name || '',
      credit: course.credit ?? 3,
      description: course.description || '',
      department_id: course.department_id || course.department?.id || '',
      teacher_id: resolvedDropdownTeacherId,
    });
    setShowModal(true);
  };

  // ============================================================================
  // 📌 ផ្នែកទី ៦៖ មុខងារនាំចេញ និងនាំចូលមុខវិជ្ជាតាមរយៈឯកសារ EXCEL (Dynamic Import)
  // ============================================================================
  const applyExcelStyling = (
    XLSX,
    worksheet,
    colWidths = [],
    textColumnIndices = []
  ) => {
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

  const handleExportExcel = async () => {
    if (!displayedCourses || displayedCourses.length === 0) {
      return;
    }

    const { default: XLSX } = await import('xlsx-js-style');

    const currentDeptName = activeDepartmentObj
      ? getDepartmentDisplayName(activeDepartmentObj)
      : '';
    const sortedCoursesForExport = sortCoursesOldestFirst(displayedCourses);

    const exportData = sortedCoursesForExport.map((c, idx) => {
      const matchedDeptObj =
        c.department ||
        departments.find((d) => String(d.id) === String(c.department_id)) ||
        activeDepartmentObj;
      const matchedTeacher = resolveCourseTeacher(c, teachers);
      return {
        'ល.រ': idx + 1,
        'កូដមុខវិជ្ជា': c.course_code || '',
        'ឈ្មោះមុខវិជ្ជា': c.course_name || '',
        'ក្រេឌីត': c.credit ?? 3,
        'ដេប៉ាតឺម៉ង់': getDepartmentDisplayName(matchedDeptObj),
        'គ្រូបង្រៀនទទួលបន្ទុក': matchedTeacher
          ? getTeacherFullName(matchedTeacher)
          : '—',
        'ការពិពណ៌នា': c.description || '',
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const colWidths = [
      { wch: 8 },
      { wch: 16 },
      { wch: 32 },
      { wch: 12 },
      { wch: 26 },
      { wch: 24 },
      { wch: 36 },
    ];
    applyExcelStyling(XLSX, worksheet, colWidths, [1]);

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Courses_List');
    const safeDeptSuffix = currentDeptName
      ? `_${currentDeptName.replace(/[\\/:*?"<>|\s]+/g, '_')}`
      : '';
    XLSX.writeFile(
      workbook,
      `Courses_List${safeDeptSuffix}_${new Date().toISOString().slice(0, 10)}.xlsx`
    );

    pushLocalNotification({
      titleKm: 'បាននាំចេញបញ្ជីមុខវិជ្ជាទៅ Excel',
      titleEn: 'Courses Exported to Excel',
      descKm: `បញ្ជីមុខវិជ្ជា (${currentDeptName || 'ទាំងអស់'}) ចំនួន ${sortedCoursesForExport.length} ត្រូវបានទាញយកជា Excel ជោគជ័យ។`,
      descEn: `${sortedCoursesForExport.length} courses were successfully exported to Excel.`,
      category: 'export',
      link: '/courses',
    });
  };

  const handleDownloadTemplate = async () => {
    const { default: XLSX } = await import('xlsx-js-style');

    const defaultDeptName = activeDepartmentObj
      ? getDepartmentDisplayName(activeDepartmentObj)
      : '';

    const blankRow = () => ({
      course_code: '',
      course_name: '',
      credit: '3',
      department: defaultDeptName,
      teacher: '',
      description: '',
    });

    const templateData = Array.from({ length: 50 }, () => blankRow());

    const worksheet = XLSX.utils.json_to_sheet(templateData);
    const colWidths = [
      { wch: 16 },
      { wch: 30 },
      { wch: 10 },
      { wch: 26 },
      { wch: 24 },
      { wch: 35 },
    ];
    applyExcelStyling(XLSX, worksheet, colWidths, [0, 2]);

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Template');
    const safeDeptSuffix = defaultDeptName
      ? `_${defaultDeptName.replace(/[\\/:*?"<>|\s]+/g, '_')}`
      : '';
    XLSX.writeFile(workbook, `course_import_template${safeDeptSuffix}.xlsx`);

    pushLocalNotification({
      titleKm: 'បានទាញយកទម្រង់គំរូ Excel មុខវិជ្ជា',
      titleEn: 'Course Excel Template Downloaded',
      descKm:
        'ទម្រង់គំរូសម្រាប់នាំចូលទិន្នន័យមុខវិជ្ជាត្រូវបានទាញយកជោគជ័យ។',
      descEn:
        'The Excel template for course import was downloaded successfully.',
      category: 'download',
      link: '/courses',
    });
  };

  const findDepartmentId = (deptNameOrCode) => {
    if (selectedDepartment !== 'all') {
      return selectedDepartment;
    }
    if (!deptNameOrCode) return null;
    const search = deptNameOrCode.toString().trim().toLowerCase();
    const found = departments.find((d) => {
      const rawName = (d.department_name || d.name || '').toLowerCase();
      return (
        rawName === search ||
        (d.department_code && d.department_code.toLowerCase() === search) ||
        (d.id && d.id.toString() === search)
      );
    });
    return found ? found.id : null;
  };

  const findTeacherId = (teacherNameOrEmail) => {
    if (!teacherNameOrEmail || !teacherNameOrEmail.toString().trim())
      return null;
    const search = teacherNameOrEmail.toString().trim().toLowerCase();
    const found = teachers.find((tItem) => {
      const fullName = `${tItem.first_name || ''} ${tItem.last_name || ''}`
        .trim()
        .toLowerCase();
      const reverseName = `${tItem.last_name || ''} ${tItem.first_name || ''}`
        .trim()
        .toLowerCase();
      return (
        fullName === search ||
        reverseName === search ||
        (tItem.email && tItem.email.toLowerCase() === search) ||
        (tItem.teacher_code && tItem.teacher_code.toLowerCase() === search) ||
        (tItem.id && tItem.id.toString() === search) ||
        (tItem.user_id && tItem.user_id.toString() === search)
      );
    });
    return found ? String(found.id) : null;
  };

  const normalizeCourseHeader = (key) => {
    const k = key.toString().trim().toLowerCase();
    if (k.includes('code') || k.includes('កូដ')) return 'course_code';
    if (
      k.includes('name') ||
      k.includes('ឈ្មោះ') ||
      k.includes('មុខវិជ្ជា')
    )
      return 'course_name';
    if (k.includes('credit') || k.includes('ក្រេឌីត')) return 'credit';
    if (
      k.includes('dept') ||
      k.includes('department') ||
      k.includes('ដេប៉ាតឺម៉ង់') ||
      k.includes('ជំនាញ')
    )
      return 'department';
    if (k.includes('teacher') || k.includes('គ្រូ')) return 'teacher';
    if (k.includes('desc') || k.includes('ពិពណ៌នា')) return 'description';
    return key;
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFileName(file.name);
    setImportError('');

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const { default: XLSX } = await import('xlsx-js-style');
        const data = evt.target.result;
        const workbook = XLSX.read(data, { type: 'array' });
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        const rawJson = XLSX.utils.sheet_to_json(worksheet, {
          defval: '',
          raw: false,
        });

        const nonEmptyRows = rawJson
          .map((row, index) => ({ row, excelRowNumber: index + 2 }))
          .filter(({ row }) => {
            const item = {};
            Object.keys(row).forEach((k) => {
              item[normalizeCourseHeader(k)] = row[k]?.toString().trim();
            });
            return Boolean(item.course_code || item.course_name);
          });

        if (nonEmptyRows.length === 0) {
          setImportPreview([]);
          setImportError(
            t(
              'រកមិនឃើញទិន្នន័យមុខវិជ្ជាក្នុងឯកសារនេះទេ!',
              'No course data found in this file!'
            )
          );
          return;
        }

        const existingCodes = new Set(
          courses.map((c) => (c.course_code || '').toLowerCase())
        );
        const fileCodes = new Set();

        const parsedRows = nonEmptyRows.map(({ row, excelRowNumber }) => {
          const item = {};
          Object.keys(row).forEach((k) => {
            item[normalizeCourseHeader(k)] = row[k]?.toString().trim();
          });

          const cleanCode = (item.course_code || '')
            .replace(/^'+/, '')
            .trim();
          const errors = [];

          if (!cleanCode) {
            errors.push(t('ខ្វះកូដមុខវិជ្ជា', 'Missing Course Code'));
          } else if (existingCodes.has(cleanCode.toLowerCase())) {
            errors.push(
              t(
                'កូដមុខវិជ្ជានេះមានក្នុងប្រព័ន្ធរួចហើយ',
                'Course code already exists'
              )
            );
          } else if (fileCodes.has(cleanCode.toLowerCase())) {
            errors.push(
              t(
                'កូដមុខវិជ្ជាស្ទួនក្នុងឯកសារនេះ',
                'Duplicate course code in file'
              )
            );
          } else {
            fileCodes.add(cleanCode.toLowerCase());
          }

          if (!item.course_name)
            errors.push(t('ខ្វះឈ្មោះមុខវិជ្ជា', 'Missing Course Name'));

          const deptId = findDepartmentId(item.department);
          const teacherId = findTeacherId(item.teacher);
          if (!deptId)
            errors.push(t('រកមិនឃើញដេប៉ាតឺម៉ង់', 'Department not found'));
          if (!item.teacher) {
            errors.push(t('ខ្វះឈ្មោះគ្រូបង្រៀន', 'Missing Teacher Name'));
          } else if (!teacherId) {
            errors.push(
              t(
                'រកមិនឃើញឈ្មោះគ្រូបង្រៀននេះក្នុងប្រព័ន្ធ',
                'Teacher not found in system'
              )
            );
          }

          return {
            rowIndex: excelRowNumber,
            data: {
              course_code: cleanCode,
              course_name: item.course_name || '',
              credit: Number(item.credit) || 3,
              department_id: deptId,
              teacher_id: teacherId,
              description: item.description || '',
            },
            isValid: errors.length === 0,
            errors,
          };
        });

        setImportPreview(parsedRows);
      } catch (err) {
        console.error('Course Excel parse error:', err);
        setImportError(
          t('មិនអាចអានឯកសារ Excel នេះបានទេ!', 'Failed to read Excel file!')
        );
      } finally {
        e.target.value = null;
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleConfirmImport = async () => {
    if (!importPreview || importPreview.length === 0 || isImporting) return;
    const validItems = importPreview
      .filter((r) => r.isValid)
      .map((r) => r.data);
    if (validItems.length === 0) {
      return;
    }

    const previewSnapshot = [...importPreview];
    const fileNameSnapshot = selectedFileName;
    const tempBatchPrefix = `temp_imp_${Date.now()}_`;

    // ✅ បង្កើតជួរបណ្ដោះអាសន្នដើម្បីបង្ហាញលើតារាងភ្លាមៗក្នុង 0ms
    const optimisticRows = validItems.map((item, idx) => {
      const matchedDept =
        departments.find((d) => String(d.id) === String(item.department_id)) ||
        null;
      const matchedTeacher =
        teachers.find(
          (tItem) => String(tItem.id) === String(item.teacher_id)
        ) || findTeacherInList(teachers, item.teacher_id);

      return {
        ...item,
        id: `${tempBatchPrefix}${idx}`,
        department: matchedDept,
        teacher: matchedTeacher,
        teacher_profile: matchedTeacher,
      };
    });

    // ✅ បិទ Modal និងបង្ហាញមុខវិជ្ជាថ្មីលើតារាងភ្លាមៗក្នុង 0ms
    setShowImportModal(false);
    setImportPreview([]);
    setSelectedFileName('');
    setImportError('');

    setCourses((prev) =>
      stripHeavyImages([...optimisticRows, ...prev]).slice(0, perPage)
    );
    setMeta((prev) => ({
      ...prev,
      total: (prev.total || 0) + optimisticRows.length,
    }));

    // ✅ បញ្ជូនទៅ Backend នៅផ្ទៃខាងក្រោយ
    try {
      const results = await Promise.allSettled(
        validItems.map((coursePayload) =>
          api.post('/admin/courses', {
            ...coursePayload,
            teacher_record_id: Number(coursePayload.teacher_id),
          })
        )
      );
      const successCount = results.filter(
        (r) => r.status === 'fulfilled'
      ).length;
      const failedCount = validItems.length - successCount;

      if (successCount === 0) {
        // ❌ បើបរាជ័យទាំងអស់ -> ដកជួរបណ្ដោះអាសន្នចេញ និងបើក Modal ប្រាប់ Error
        setCourses((prev) =>
          prev.filter((c) => !String(c.id).startsWith(tempBatchPrefix))
        );
        setMeta((prev) => ({
          ...prev,
          total: Math.max(0, (prev.total || 0) - optimisticRows.length),
        }));

        const firstErr = results.find((r) => r.status === 'rejected')?.reason;
        const apiErrors = firstErr?.response?.data?.errors;
        const firstValidationMsg = apiErrors
          ? Object.values(apiErrors).flat()[0]
          : null;
        const errMsg =
          firstValidationMsg ||
          firstErr?.response?.data?.message ||
          t('មានបញ្ហាក្នុងការនាំចូលមុខវិជ្ជា!', 'Error importing courses!');

        setImportPreview(previewSnapshot);
        setSelectedFileName(fileNameSnapshot);
        setImportError(String(errMsg));
        setShowImportModal(true);
        return;
      }

      clearCoursesCache();
      ADMIN_COURSES_MEM_CACHE.lastSyncedAt = 0;

      pushLocalNotification({
        titleKm: 'បាននាំចូលមុខវិជ្ជាពី Excel',
        titleEn: 'Courses Imported from Excel',
        descKm: `មុខវិជ្ជាចំនួន ${successCount} ត្រូវបាននាំចូលទៅក្នុងប្រព័ន្ធជោគជ័យ${
          failedCount > 0 ? ` (បរាជ័យ ${failedCount})` : ''
        }។`,
        descEn: `${successCount} courses were imported successfully${
          failedCount > 0 ? ` (${failedCount} failed)` : ''
        }.`,
        category: 'import',
        link: '/courses',
      });

      // ✅ ទាញ ID ពិតពី Database មកជំនួសស្ងៀមៗនៅផ្ទៃខាងក្រោយ
      fetchCourses(true);
    } catch (error) {
      console.error('Import courses error:', error);
      setCourses((prev) =>
        prev.filter((c) => !String(c.id).startsWith(tempBatchPrefix))
      );
      setMeta((prev) => ({
        ...prev,
        total: Math.max(0, (prev.total || 0) - optimisticRows.length),
      }));

      setImportPreview(previewSnapshot);
      setSelectedFileName(fileNameSnapshot);
      setImportError(
        t('មានបញ្ហាក្នុងការនាំចូលមុខវិជ្ជា!', 'Error importing courses!')
      );
      setShowImportModal(true);
    }
  };

  // ============================================================================
  // 📌 ផ្នែកទី ៧៖ ការបង្ហាញទម្រង់ផ្ទៃមុខកម្មវិធី (JSX UI RENDERING)
  // ============================================================================
  return (
    <div className="crs-page-bg px-3 py-4 sm:p-5 lg:p-6 max-w-7xl mx-auto bg-gray-50 min-h-screen space-y-5 sm:space-y-6 pb-28 md:pb-12 animate-fadeIn">
      
      {/* ------------------------------------------------------------------ */}
      {/* 7.1. ផ្ទាំងក្បាលខាងលើ (Header Banner) និងប៊ូតុងសកម្មភាពគោល           */}
      {/* ------------------------------------------------------------------ */}
      <div className="relative overflow-hidden rounded-2xl sm:rounded-[1.5rem] bg-gradient-to-r from-blue-950 via-blue-900 to-indigo-950 text-white p-5 sm:p-7 lg:p-8 shadow-xl border border-blue-900">
        {/* ✅ លាក់ Blur ធំៗលើទូរស័ព្ទដើម្បីកុំឱ្យធ្លាក់ FPS ពេលអូស */}
        <div className="hidden md:block absolute top-0 right-0 w-64 h-64 bg-yellow-500/5 rounded-full blur-3xl pointer-events-none"></div>
        <div className="hidden md:block absolute -bottom-10 -left-10 w-48 h-48 bg-blue-500/10 rounded-full blur-2xl pointer-events-none"></div>

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-6">
          <div className="space-y-2 sm:space-y-3 min-w-0">
            <h1 className="text-xl sm:text-2xl md:text-[26px] lg:text-3xl font-extrabold tracking-tight flex items-center gap-3">
              <div className="p-2.5 sm:p-3 bg-white/15 md:bg-white/10 md:backdrop-blur-md rounded-xl border border-white/20 shrink-0">
                <BookOpenIcon className="h-6 w-6 sm:h-7 sm:w-7 lg:h-8 lg:w-8 text-yellow-400" />
              </div>
              <span className="truncate">{t('គ្រប់គ្រងមុខវិជ្ជា', 'Manage Courses')}</span>
            </h1>
            <p
              className={`text-blue-200/80 text-xs sm:text-sm font-medium leading-relaxed ${
                selectedDepartment === 'all' ? 'max-w-2xl' : 'max-w-xl'
              }`}
            >
              {selectedDepartment === 'all'
                ? t(
                    'សូមចុចជ្រើសរើសកាតដេប៉ាតឺម៉ង់ខាងក្រោម ដើម្បីបន្ថែមមុខវិជ្ជាថ្មី នាំចូល ឬនាំចេញទិន្នន័យ Excel តាមដេប៉ាតឺម៉ង់។',
                    'Please select a department card below to add courses, import, or export Excel data by department.'
                  )
                : t(
                    'បង្កើត កែប្រែ និងលុបមុខវិជ្ជាតាមដេប៉ាតឺម៉ង់ រួមជាមួយការចាត់តាំងគ្រូបង្រៀន ឬនាំចូលពី Excel ។',
                    'Create, edit, and manage courses by department along with teacher assignments or Excel import.'
                  )}
            </p>
          </div>

          {selectedDepartment !== 'all' && (
            <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0 animate-fadeIn">
              <button
                type="button"
                onClick={handleExportExcel}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center px-3.5 py-2.5 sm:px-4 sm:py-3 bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold rounded-xl shadow-lg transition-all hover:-translate-y-0.5 cursor-pointer"
                title={t(
                  'នាំចេញបញ្ជីមុខវិជ្ជាជា Excel',
                  'Export course list to Excel'
                )}
              >
                <DocumentIcon className="h-4 w-4 sm:h-5 sm:w-5 mr-1.5 sm:mr-2 shrink-0" />
                <span>{t('នាំចេញ Excel', 'Export Excel')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setImportPreview([]);
                  setSelectedFileName('');
                  setImportError('');
                  setShowImportModal(true);
                }}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center px-3.5 py-2.5 sm:px-4 sm:py-3 bg-emerald-500 hover:bg-emerald-400 text-white text-xs sm:text-sm font-bold rounded-xl shadow-lg transition-all hover:-translate-y-0.5 cursor-pointer"
                title={t(
                  'នាំចូលទិន្នន័យមុខវិជ្ជាពី Excel',
                  'Import course data from Excel'
                )}
              >
                <DocumentIcon className="h-4 w-4 sm:h-5 sm:w-5 mr-1.5 sm:mr-2 shrink-0" />
                <span>{t('នាំចូល Excel', 'Import Excel')}</span>
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="w-full sm:w-auto inline-flex items-center justify-center px-5 py-2.5 sm:px-6 sm:py-3 bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-bold rounded-xl shadow-lg transition-all hover:-translate-y-0.5 cursor-pointer"
              >
                <PlusIcon className="h-4 w-4 sm:h-5 sm:w-5 mr-1.5 sm:mr-2 shrink-0" />
                <span>{t('បន្ថែមមុខវិជ្ជា', 'Add Course')}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* 7.2. ផ្នែកកាតដេប៉ាតឺម៉ង់ (Department Filter Cards)                    */}
      {/* ------------------------------------------------------------------ */}
      <div className="relative flex items-center group/cards">
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => scrollDepartmentCards('left')}
            className="crs-scroll-arrow hidden sm:flex absolute -left-3 z-20 h-9 w-9 rounded-full bg-white/90 hover:bg-white md:backdrop-blur-md border border-gray-200/90 text-gray-700 hover:text-blue-600 shadow-[0_4px_12px_rgba(0,0,0,0.12)] items-center justify-center transition-all duration-200 hover:scale-105 cursor-pointer"
            title={t('អូសទៅឆ្វេង', 'Scroll Left')}
          >
            <ChevronLeftIcon className="h-4 w-4 stroke-[2.5]" />
          </button>
        )}

        <div
          ref={cardsScrollRef}
          onScroll={checkCardsScroll}
          onMouseDown={handleCardsMouseDown}
          onMouseMove={handleCardsMouseMove}
          onMouseUp={handleCardsMouseUpOrLeave}
          onMouseLeave={handleCardsMouseUpOrLeave}
          className={`hide-scrollbar flex items-stretch gap-3 sm:gap-4 overflow-x-auto py-1 px-1 w-full select-none ${
            isDraggingCards ? 'cursor-grabbing' : 'cursor-grab scroll-smooth'
          }`}
        >
          <button
            type="button"
            onClick={() => handleSelectDepartmentCard('all')}
            className={`shrink-0 w-[195px] sm:w-[235px] text-left p-4 sm:p-5 rounded-2xl border transition-all duration-200 flex flex-col justify-between min-h-[115px] sm:min-h-[125px] ${
              isDraggingCards ? 'cursor-grabbing' : 'cursor-pointer'
            } ${
              selectedDepartment === 'all'
                ? 'bg-gradient-to-br from-blue-900 to-indigo-950 text-white border-blue-800 shadow-lg -translate-y-0.5'
                : 'crs-dept-card bg-white text-gray-900 border-gray-100 hover:border-blue-200 hover:shadow-md shadow-sm'
            }`}
          >
            <div className="flex items-start justify-between w-full">
              <div
                className={`h-9 w-9 sm:h-10 sm:w-10 rounded-xl flex items-center justify-center border ${
                  selectedDepartment === 'all'
                    ? 'bg-white/15 text-white border-white/20'
                    : 'crs-dept-blue bg-blue-50 text-blue-600 border-blue-100'
                }`}
              >
                <Squares2X2Icon className="h-4 w-4 sm:h-5 sm:w-5" />
              </div>
              <span
                className={`text-xl sm:text-2xl font-extrabold ${
                  selectedDepartment === 'all'
                    ? 'text-white'
                    : 'crs-text-primary text-gray-900'
                }`}
              >
                {departmentCounts.all || 0}
              </span>
            </div>
            <div className="mt-3 sm:mt-4">
              <p
                className={`text-xs sm:text-sm font-extrabold truncate ${
                  selectedDepartment === 'all'
                    ? 'text-white'
                    : 'crs-text-primary text-gray-900'
                }`}
              >
                {t('មុខវិជ្ជាទាំងអស់', 'All Courses')}
              </p>
              <p
                className={`text-[11px] sm:text-xs font-medium mt-0.5 truncate ${
                  selectedDepartment === 'all'
                    ? 'text-blue-200/80'
                    : 'crs-text-secondary text-gray-500'
                }`}
              >
                {t('គ្រប់ដេប៉ាតឺម៉ង់', 'All Departments')}
              </p>
            </div>
          </button>

          {departments.map((dept, index) => {
            const isSelected = String(selectedDepartment) === String(dept.id);
            const theme = DEPT_CARD_THEMES[index % DEPT_CARD_THEMES.length];
            const count = departmentCounts[dept.id] || 0;
            const deptName = getDepartmentDisplayName(dept);
            return (
              <button
                key={dept.id}
                type="button"
                onClick={() => handleSelectDepartmentCard(dept.id)}
                className={`shrink-0 w-[195px] sm:w-[235px] text-left p-4 sm:p-5 rounded-2xl border transition-all duration-200 flex flex-col justify-between min-h-[115px] sm:min-h-[125px] ${
                  isDraggingCards ? 'cursor-grabbing' : 'cursor-pointer'
                } ${
                  isSelected
                    ? 'bg-gradient-to-br from-blue-900 to-indigo-950 text-white border-blue-800 shadow-lg -translate-y-0.5'
                    : 'crs-dept-card bg-white text-gray-900 border-gray-100 hover:border-blue-200 hover:shadow-md shadow-sm'
                }`}
              >
                <div className="flex items-start justify-between w-full">
                  <div
                    className={`h-9 w-9 sm:h-10 sm:w-10 rounded-xl flex items-center justify-center border ${
                      isSelected
                        ? 'bg-white/15 text-white border-white/20'
                        : `${theme.darkClass} ${theme.bg} ${theme.text} ${theme.border}`
                    }`}
                  >
                    <AcademicCapIcon className="h-4 w-4 sm:h-5 sm:w-5" />
                  </div>
                  <span
                    className={`text-xl sm:text-2xl font-extrabold ${
                      isSelected
                        ? 'text-white'
                        : 'crs-text-primary text-gray-900'
                    }`}
                  >
                    {count}
                  </span>
                </div>
                <div className="mt-3 sm:mt-4">
                  <p
                    className={`text-xs sm:text-sm font-extrabold truncate ${
                      isSelected
                        ? 'text-white'
                        : 'crs-text-primary text-gray-900'
                    }`}
                    title={deptName}
                  >
                    {deptName}
                  </p>
                  <p
                    className={`text-[11px] sm:text-xs font-medium mt-0.5 truncate ${
                      isSelected
                        ? 'text-blue-200/80'
                        : 'crs-text-secondary text-gray-500'
                    }`}
                  >
                    {t('មុខវិជ្ជាសិក្សា', 'Department Courses')}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        {canScrollRight && (
          <button
            type="button"
            onClick={() => scrollDepartmentCards('right')}
            className="crs-scroll-arrow hidden sm:flex absolute -right-3 z-20 h-9 w-9 rounded-full bg-white/90 hover:bg-white md:backdrop-blur-md border border-gray-200/90 text-gray-700 hover:text-blue-600 shadow-[0_4px_12px_rgba(0,0,0,0.12)] items-center justify-center transition-all duration-200 hover:scale-105 cursor-pointer"
            title={t('អូសទៅស្ដាំ', 'Scroll Right')}
          >
            <ChevronRightIcon className="h-4 w-4 stroke-[2.5]" />
          </button>
        )}
      </div>


      {/* ------------------------------------------------------------------ */}
      {/* 7.3. ប្រអប់ស្វែងរកមុខវិជ្ជា (Search Box)                              */}
      {/* ------------------------------------------------------------------ */}
      <div className="crs-surface-card bg-white rounded-2xl border border-gray-100 shadow-sm p-3.5 sm:p-4 flex flex-col md:flex-row gap-3.5 sm:gap-4 items-center justify-between">
        <div className="relative w-full md:max-w-md shrink-0">
          <MagnifyingGlassIcon className="absolute left-3.5 sm:left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
          <input
            type="text"
            placeholder={t(
              'ស្វែងរកឈ្មោះមុខវិជ្ជា, កូដ, ដេប៉ាតឺម៉ង់ ឬគ្រូបង្រៀន...',
              'Search course name, code, department, or teacher...'
            )}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="crs-input w-full pl-10 sm:pl-11 pr-10 py-2.5 border border-gray-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 bg-gray-50/50 hover:bg-gray-50 focus:bg-white font-medium text-gray-800 transition-colors shadow-sm"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors cursor-pointer p-1"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-end w-full md:w-auto">
          <span className="crs-text-secondary text-xs font-bold text-gray-500">
            {t('បង្ហាញ៖', 'Showing:')}{' '}
            <strong className="text-blue-600 dark:text-blue-400">
              {displayedCourses.length}
            </strong>{' '}
            {t('មុខវិជ្ជា', 'Courses')}
          </span>
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* 7.4. តារាងបង្ហាញបញ្ជីមុខវិជ្ជា (Table on iPad/Desktop, Cards on Phone) */}
      {/* ------------------------------------------------------------------ */}
      <div className="crs-surface-card bg-white rounded-2xl sm:rounded-[1.5rem] border border-gray-200 shadow-sm overflow-hidden">
        <div className="crs-table-bar px-4 sm:px-6 py-4 sm:py-5 border-b border-gray-100 bg-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="crs-text-primary text-base sm:text-[18px] font-extrabold text-gray-900 truncate">
              {activeDepartmentObj
                ? `${t('បញ្ជីមុខវិជ្ជា', 'Courses List')} - ${getDepartmentDisplayName(activeDepartmentObj)}`
                : t('បញ្ជីមុខវិជ្ជាទាំងអស់', 'All Courses List')}
            </h2>
          </div>
          {selectedDepartment !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedDepartment('all')}
              className="crs-badge-blue text-xs font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              {t('បង្ហាញគ្រប់ដេប៉ាតឺម៉ង់វិញ', 'Show All Departments')}
            </button>
          )}
        </div>

        {/* 💻 iPad, Laptop & Desktop Table View (`hidden md:block`) */}
        <div className="hidden md:block overflow-x-auto hide-scrollbar">
          <table className="min-w-full border-collapse">
            <thead className="crs-table-head bg-gray-50 border-b border-gray-100">
              <tr>
                <th className="px-5 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap sticky left-0 bg-inherit z-10">
                  {t('មុខវិជ្ជា', 'Course')}
                </th>
                <th className="px-4 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                  {t('កូដ', 'Code')}
                </th>
                <th className="px-4 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                  {t('ដេប៉ាតឺម៉ង់', 'Department')}
                </th>
                <th className="px-4 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                  {t('គ្រូបង្រៀន', 'Teacher')}
                </th>
                <th className="px-4 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                  {t('ក្រេឌីត', 'Credit')}
                </th>
                <th className="px-5 py-4 text-center text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                  {t('សកម្មភាព', 'Actions')}
                </th>
              </tr>
            </thead>
            <tbody className="crs-table-body bg-white">
              {displayedCourses.length === 0 ? (
                <tr>
                  <td colSpan="6" className="px-4 py-16 text-center text-gray-500">
                    <div className="flex flex-col items-center">
                      <BookOpenIcon className="h-16 w-16 text-gray-300 mb-3" />
                      <p className="crs-text-primary font-bold text-gray-600 text-base">
                        {searchTerm
                          ? t('មិនឃើញលទ្ធផលស្វែងរក', 'No search results found')
                          : activeDepartmentObj
                          ? t(
                              `មិនទាន់មានមុខវិជ្ជាក្នុងដេប៉ាតឺម៉ង់ «${getDepartmentDisplayName(activeDepartmentObj)}» នៅឡើយទេ`,
                              'No courses in this department yet'
                            )
                          : t('មិនទាន់មានមុខវិជ្ជានៅឡើយទេ', 'No courses available yet')}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                displayedCourses.map((course) => {
                  const matchedDeptObj =
                    course.department ||
                    departments.find(
                      (d) => String(d.id) === String(course.department_id)
                    );
                  const teacher = resolveCourseTeacher(course, teachers);

                  return (
                    <tr
                      key={course.id}
                      className="crs-table-row hover:bg-blue-50/30 transition-colors"
                    >
                      <td className="px-5 py-4 whitespace-nowrap sticky left-0 bg-inherit z-10">
                        <div className="flex items-center">
                          <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 flex items-center justify-center text-white font-medium text-sm shadow-sm shrink-0">
                            <BookOpenIcon className="h-5 w-5" />
                          </div>
                          <div className="ml-3">
                            <div className="crs-text-primary text-sm font-extrabold text-gray-900">
                              {course.course_name}
                            </div>
                            <div className="crs-text-secondary text-xs text-gray-500 font-medium line-clamp-1 max-w-xs">
                              {course.description ||
                                t('គ្មានការពិពណ៌នា', 'No description')}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap">
                        <span className="crs-code-pill px-2.5 py-1 text-xs font-bold font-mono bg-gray-100 border border-gray-200 text-gray-700 rounded-lg">
                          {course.course_code}
                        </span>
                      </td>
                      <td className="crs-text-secondary px-4 py-4 whitespace-nowrap text-sm font-medium text-gray-600">
                        {getDepartmentDisplayName(matchedDeptObj)}
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap">
                        {teacher ? (
                          <span className="crs-text-primary text-sm font-bold text-gray-800">
                            {getTeacherFullName(teacher)}
                          </span>
                        ) : (
                          <span className="crs-text-secondary text-gray-400 font-medium">
                            —
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap">
                        <span className="crs-badge-amber px-3 py-1 text-xs font-bold rounded-lg border bg-amber-50 text-amber-700 border-amber-200">
                          {course.credit} {t('ក្រេឌីត', 'Credits')}
                        </span>
                      </td>
                      <td className="px-5 py-4 whitespace-nowrap text-center">
                        <div className="flex items-center justify-center space-x-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(course)}
                            className="crs-action-edit p-2 text-indigo-600 hover:text-indigo-900 hover:bg-indigo-50 border border-transparent hover:border-indigo-100 rounded-xl transition-colors cursor-pointer"
                            title={t('កែប្រែ', 'Edit')}
                          >
                            <PencilSquareIcon className="h-5 w-5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteClick(course)}
                            className="crs-action-delete p-2 text-rose-600 hover:text-rose-900 hover:bg-rose-50 border border-transparent hover:border-rose-100 rounded-xl transition-colors cursor-pointer"
                            title={t('លុប', 'Delete')}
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

        {/* 📱 Mobile App-Like Course Cards View (`md:hidden`) */}
        <div className="md:hidden p-3.5 space-y-3 bg-gray-50/40">
          {displayedCourses.length === 0 ? (
            <div className="crs-dept-card py-12 px-4 text-center bg-white rounded-2xl border border-dashed border-gray-200">
              <BookOpenIcon className="h-14 w-14 text-gray-300 mx-auto mb-2.5" />
              <p className="crs-text-primary font-extrabold text-gray-700 text-sm">
                {searchTerm
                  ? t('មិនឃើញលទ្ធផលស្វែងរក', 'No search results found')
                  : activeDepartmentObj
                  ? t(
                      `មិនទាន់មានមុខវិជ្ជាក្នុងដេប៉ាតឺម៉ង់ «${getDepartmentDisplayName(activeDepartmentObj)}» នៅឡើយទេ`,
                      'No courses in this department yet'
                    )
                  : t('មិនទាន់មានមុខវិជ្ជានៅឡើយទេ', 'No courses available yet')}
              </p>
            </div>
          ) : (
            displayedCourses.map((course) => {
              const matchedDeptObj =
                course.department ||
                departments.find(
                  (d) => String(d.id) === String(course.department_id)
                );
              const teacher = resolveCourseTeacher(course, teachers);

              return (
                <div
                  key={`mob-crs-${course.id}`}
                  className="crs-dept-card bg-white rounded-2xl border border-gray-200/80 p-3.5 shadow-2xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 flex items-center justify-center text-white shadow-2xs shrink-0 mt-0.5">
                        <BookOpenIcon className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="crs-text-primary text-sm font-extrabold text-gray-900 leading-snug line-clamp-2">
                          {course.course_name}
                        </h3>
                        <p className="crs-text-secondary text-xs text-gray-500 font-medium line-clamp-1 mt-0.5">
                          {course.description ||
                            t('គ្មានការពិពណ៌នា', 'No description')}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(course)}
                        className="crs-action-edit p-2 text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors cursor-pointer"
                        title={t('កែប្រែ', 'Edit')}
                      >
                        <PencilSquareIcon className="h-5 w-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteClick(course)}
                        className="crs-action-delete p-2 text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                        title={t('លុប', 'Delete')}
                      >
                        <TrashIcon className="h-5 w-5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="crs-code-pill px-2.5 py-1 text-[11px] font-bold font-mono bg-gray-100 border border-gray-200 text-gray-700 rounded-lg">
                      {course.course_code}
                    </span>
                    <span className="crs-badge-amber px-2.5 py-1 text-[11px] font-bold rounded-lg border bg-amber-50 text-amber-700 border-amber-200">
                      {course.credit} {t('ក្រេឌីត', 'Credits')}
                    </span>
                  </div>

                  <div className="pt-2.5 border-t border-gray-100 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="crs-text-secondary inline-flex items-center gap-1.5 font-semibold text-gray-600 truncate max-w-[55%]">
                      <BuildingLibraryIcon className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                      <span className="truncate">
                        {getDepartmentDisplayName(matchedDeptObj)}
                      </span>
                    </span>

                    <span className="crs-text-primary inline-flex items-center gap-1 font-bold text-gray-800 truncate max-w-[42%]">
                      <UserIcon className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                      <span className="truncate">
                        {teacher ? getTeacherFullName(teacher) : '—'}
                      </span>
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* ---------------------------------------------------------------- */}
        {/* 7.5. របារប្តូរទំព័រ (Sliding Window Pagination)                   */}
        {/* ---------------------------------------------------------------- */}
        {meta.last_page > 1 && (
          <div className="crs-pagination-bar px-4 sm:px-6 py-4 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3 bg-gray-50/50">
            <p className="crs-text-secondary text-xs font-bold text-gray-600">
              {t('ទំព័រ', 'Page')} {meta.current_page} / {meta.last_page} (
              {displayedCourses.length} {t('មុខវិជ្ជា', 'total')})
            </p>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={meta.current_page === 1}
                className="crs-page-btn px-3.5 sm:px-4 py-2 text-xs font-bold bg-white border border-gray-200 rounded-xl hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {t('មុន', 'Previous')}
              </button>
              {paginationPages.map((pageNum) => (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => setPage(pageNum)}
                  className={`px-3 py-2 text-xs font-bold rounded-xl transition-colors cursor-pointer ${
                    meta.current_page === pageNum
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'crs-page-btn bg-white border border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  {pageNum}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(meta.last_page, p + 1))}
                disabled={meta.current_page === meta.last_page}
                className="crs-page-btn px-3.5 sm:px-4 py-2 text-xs font-bold bg-white border border-gray-200 rounded-xl hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {t('បន្ទាប់', 'Next')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* 7.6. ផ្ទាំង Modal បង្កើត ឬកែប្រែមុខវិជ្ជា (Bottom Sheet on Phone)      */}
      {/* ------------------------------------------------------------------ */}
      {showModal && (
        <div className="fixed inset-0 m-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 md:backdrop-blur-md p-0 sm:p-4 overflow-y-auto">
          <div className="crs-modal-card bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-2xl flex flex-col max-h-[92vh] sm:max-h-[90vh] overflow-hidden border border-transparent">
            <div className="crs-modal-bar flex justify-between items-center p-5 sm:p-7 border-b border-gray-100">
              <div>
                <h2 className="crs-text-primary text-lg sm:text-xl font-extrabold text-gray-900 flex items-center gap-2.5">
                  <span className="crs-badge-indigo bg-indigo-100 text-indigo-600 p-2 sm:p-2.5 rounded-xl border border-indigo-200">
                    <BookOpenIcon className="h-5 w-5 sm:h-6 sm:w-6" />
                  </span>
                  {editingCourse
                    ? t('កែប្រែមុខវិជ្ជា', 'Edit Course')
                    : t('បន្ថែមមុខវិជ្ជាថ្មី', 'Add New Course')}
                </h2>
                {!editingCourse && activeDepartmentObj && (
                  <p className="crs-text-secondary text-xs text-gray-500 font-bold mt-1 ml-11 sm:ml-12">
                    {t('ដេប៉ាតឺម៉ង់៖', 'Department:')}{' '}
                    <span className="text-indigo-600 dark:text-indigo-400">
                      {getDepartmentDisplayName(activeDepartmentObj)}
                    </span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowModal(false);
                  setFormError('');
                }}
                className="crs-close-btn p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer"
              >
                <XMarkIcon className="h-6 w-6" />
              </button>
            </div>

            <div className="p-5 sm:p-7 overflow-y-auto flex-1">
              <form
                id="courseForm"
                onSubmit={handleSubmit}
                className="space-y-4 sm:space-y-5"
              >
                {formError && (
                  <div className="crs-warning-box p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-rose-600">
                    <ExclamationCircleIcon className="h-5 w-5 shrink-0 mt-0.5" />
                    <p className="text-xs font-bold leading-relaxed">
                      {formError}
                    </p>
                  </div>
                )}

                <div>
                  <label className="crs-label block text-sm font-bold text-gray-700 mb-1.5">
                    {t('ឈ្មោះមុខវិជ្ជា', 'Course Name')}{' '}
                    <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="course_name"
                    required
                    value={formData.course_name}
                    onChange={handleInputChange}
                    className="crs-input w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 font-medium transition-colors shadow-sm"
                    placeholder={t('បញ្ចូលឈ្មោះមុខវិជ្ជា...', 'Enter course name...')}
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
                  <div>
                    <label className="crs-label block text-sm font-bold text-gray-700 mb-1.5">
                      {t('កូដមុខវិជ្ជា', 'Course Code')}{' '}
                      <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      name="course_code"
                      required
                      value={formData.course_code}
                      onChange={handleInputChange}
                      className="crs-input w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 font-medium transition-colors shadow-sm font-mono"
                      placeholder={t('ឧ. CS101', 'e.g. CS101')}
                    />
                  </div>
                  <div>
                    <label className="crs-label block text-sm font-bold text-gray-700 mb-1.5">
                      {t('ក្រេឌីត', 'Credit')}{' '}
                      <span className="text-rose-500">*</span>
                    </label>
                    <select
                      name="credit"
                      required
                      value={formData.credit}
                      onChange={handleInputChange}
                      className="crs-input w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 font-medium transition-colors bg-white shadow-sm"
                    >
                      <option value="" disabled>
                        {t('ជ្រើសរើសក្រេឌីត', 'Select Credit')}
                      </option>
                      {[1, 2, 3, 4, 5, 6].map((cr) => (
                        <option key={cr} value={cr}>
                          {cr} {t('ក្រេឌីត', 'Credits')}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="crs-label block text-sm font-bold text-gray-700 mb-1.5">
                      {t('ដេប៉ាតឺម៉ង់', 'Department')}{' '}
                      <span className="text-rose-500">*</span>
                    </label>
                    <select
                      name="department_id"
                      required
                      disabled={
                        Boolean(editingCourse) || selectedDepartment !== 'all'
                      }
                      value={formData.department_id}
                      onChange={handleInputChange}
                      className={`crs-input w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 font-medium transition-colors bg-white shadow-sm ${
                        Boolean(editingCourse) || selectedDepartment !== 'all'
                          ? 'opacity-80 cursor-not-allowed bg-gray-100 font-bold text-indigo-900'
                          : ''
                      }`}
                    >
                      <option value="" disabled>
                        {t('ជ្រើសរើសដេប៉ាតឺម៉ង់', 'Select Department')}
                      </option>
                      {departments.map((dept) => (
                        <option key={dept.id} value={dept.id}>
                          {getDepartmentDisplayName(dept)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="crs-label block text-sm font-bold text-gray-700 mb-1.5">
                      {t('គ្រូបង្រៀនទទួលបន្ទុក', 'Assigned Teacher')}{' '}
                      <span className="text-rose-500">*</span>
                    </label>
                    <select
                      name="teacher_id"
                      required
                      value={formData.teacher_id}
                      onChange={handleInputChange}
                      className="crs-input w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 font-medium transition-colors bg-white shadow-sm"
                    >
                      <option value="" disabled>
                        {t('ជ្រើសរើសគ្រូបង្រៀន', 'Select Teacher')}
                      </option>
                      {availableTeachersForModal.map((teacher) => (
                        <option key={teacher.id} value={String(teacher.id)}>
                          {getTeacherFullName(teacher)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="crs-label block text-sm font-bold text-gray-700 mb-1.5">
                    {t('ការពិពណ៌នា', 'Description')}
                  </label>
                  <textarea
                    name="description"
                    rows={3}
                    value={formData.description}
                    onChange={handleInputChange}
                    className="crs-input w-full px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-600 font-medium transition-colors resize-none shadow-sm"
                    placeholder={t(
                      'ពិពណ៌នាអំពីមុខវិជ្ជា...',
                      'Describe the course...'
                    )}
                  />
                </div>
              </form>
            </div>

            <div className="crs-modal-bar p-5 sm:p-7 border-t border-gray-100 flex justify-end space-x-3 bg-gray-50/50 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowModal(false);
                  setFormError('');
                }}
                className="crs-cancel-btn px-5 sm:px-6 py-3 text-sm font-bold text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors cursor-pointer"
              >
                {t('បោះបង់', 'Cancel')}
              </button>
              <button
                type="submit"
                form="courseForm"
                disabled={isSubmitting}
                className="px-5 sm:px-6 py-3 text-sm font-bold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 disabled:opacity-50 transition-colors shadow-md flex items-center gap-2 cursor-pointer"
              >
                {isSubmitting ? (
                  <ArrowPathIcon className="h-5 w-5 animate-spin" />
                ) : (
                  <BookOpenIcon className="h-5 w-5" />
                )}
                {editingCourse
                  ? t('រក្សាទុកការកែប្រែ', 'Save Changes')
                  : t('បង្កើតមុខវិជ្ជា', 'Create Course')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* 7.7. ផ្ទាំង Modal សម្រាប់នាំចូលមុខវិជ្ជាពី Excel (Bottom Sheet on Phone) */}
      {/* ------------------------------------------------------------------ */}
      {showImportModal && (
        <div className="fixed inset-0 m-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 md:backdrop-blur-md p-0 sm:p-4 overflow-y-auto">
          <div className="crs-modal-card bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-2xl flex flex-col max-h-[92vh] sm:max-h-[90vh] overflow-hidden border border-transparent">
            <div className="crs-modal-bar flex justify-between items-center p-5 border-b border-gray-100">
              <div>
                <h2 className="crs-text-primary text-base sm:text-lg font-extrabold text-gray-900 flex items-center gap-2">
                  <span className="crs-badge-emerald bg-emerald-100 text-emerald-600 p-2 rounded-xl border border-emerald-200">
                    <DocumentIcon className="h-5 w-5" />
                  </span>
                  {t('នាំចូលមុខវិជ្ជាពី Excel', 'Import Courses from Excel')}
                </h2>
                {activeDepartmentObj && (
                  <p className="crs-text-secondary text-xs text-gray-500 font-bold mt-1 ml-11">
                    {t('ដេប៉ាតឺម៉ង់គោលដៅ៖', 'Target Department:')}{' '}
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {getDepartmentDisplayName(activeDepartmentObj)}
                    </span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowImportModal(false);
                  setImportPreview([]);
                  setSelectedFileName('');
                  setImportError('');
                }}
                className="crs-close-btn p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer"
              >
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-5">
              {importError && (
                <div className="crs-warning-box p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-rose-600">
                  <ExclamationCircleIcon className="h-5 w-5 shrink-0 mt-0.5" />
                  <p className="text-xs font-bold leading-relaxed">
                    {importError}
                  </p>
                </div>
              )}

              <div className="crs-import-info bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div>
                  <h4 className="crs-import-title font-extrabold text-emerald-900 text-sm">
                    {t('ណែនាំសម្រាប់ការនាំចូល៖', 'Import Instructions:')}
                  </h4>
                  <p className="crs-import-desc text-xs font-medium text-emerald-700 mt-1">
                    {activeDepartmentObj
                      ? t(
                          `មុខវិជ្ជាទាំងអស់ក្នុងឯកសារនេះ នឹងត្រូវដាក់បញ្ចូលទៅក្នុងដេប៉ាតឺម៉ង់ «${getDepartmentDisplayName(activeDepartmentObj)}» ដោយស្វ័យប្រវត្តិ។`,
                          `All courses in this file will be automatically assigned to "${getDepartmentDisplayName(activeDepartmentObj)}".`
                        )
                      : t(
                          'សូមទាញយកទម្រង់គំរូ Excel ហើយបំពេញកូដ ឈ្មោះមុខវិជ្ជា ដេប៉ាតឺម៉ង់ និងឈ្មោះគ្រូបង្រៀនឱ្យបានត្រឹមត្រូវ។',
                          'Please download the template and fill in course code, name, department, and teacher.'
                        )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="crs-template-btn inline-flex items-center px-4 py-2 bg-white border border-emerald-300 text-emerald-800 text-xs font-bold rounded-lg hover:bg-emerald-100 transition-colors shrink-0 shadow-sm cursor-pointer"
                >
                  <DocumentIcon className="h-4 w-4 mr-1.5 text-emerald-600" />
                  {t('ទាញយកគំរូ', 'Template')}
                </button>
              </div>

              <div>
                <label className="crs-label block text-sm font-bold text-gray-700 mb-2">
                  {t(
                    'ជ្រើសរើស ឬទម្លាក់ឯកសារ Excel (.xlsx, .xls)',
                    'Select or drop Excel file'
                  )}
                </label>
                <div className="relative group">
                  <input
                    type="file"
                    accept=".xlsx, .xls, .csv"
                    onChange={handleFileUpload}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                    title={t(
                      'ចុចទីនេះដើម្បីជ្រើសរើសឯកសារ',
                      'Click here to select file'
                    )}
                  />
                  <div
                    className={`crs-dropzone border-2 border-dashed rounded-xl py-6 px-4 flex flex-col items-center justify-center text-center transition-all duration-200 shadow-sm ${
                      selectedFileName
                        ? 'border-emerald-500 bg-emerald-50'
                        : 'border-emerald-300 bg-emerald-50/40 group-hover:bg-emerald-50 group-hover:border-emerald-500 group-hover:shadow-md'
                    }`}
                  >
                    {selectedFileName ? (
                      <>
                        <div className="p-2.5 bg-emerald-500 rounded-full mb-3 shadow-sm border border-emerald-600">
                          <DocumentTextIcon className="h-6 w-6 text-white" />
                        </div>
                        <h3 className="crs-import-title text-sm font-extrabold text-emerald-900 mb-1.5 break-all">
                          {selectedFileName}
                        </h3>
                        <p className="crs-import-desc text-xs text-emerald-600 font-medium">
                          {t('ចុចដើម្បីផ្លាស់ប្តូរឯកសារ', 'Click to change file')}
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="crs-badge-emerald p-2.5 bg-emerald-100 rounded-full mb-3 group-hover:scale-110 transition-transform duration-200 shadow-sm border border-emerald-200">
                          <DocumentIcon className="h-6 w-6 text-emerald-600" />
                        </div>
                        <h3 className="crs-import-title text-sm font-extrabold text-emerald-900 mb-1.5">
                          {t(
                            'ចុចទីនេះ ឬទាញឯកសារទម្លាក់ទីនេះ',
                            'Click to upload or drag and drop'
                          )}
                        </h3>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {importPreview.length > 0 &&
                importPreview.some((r) => !r.isValid) && (
                  <div className="crs-warning-box mt-4 p-4 bg-rose-50/50 border border-rose-200 rounded-xl flex flex-wrap items-center justify-between gap-4 animate-fadeIn">
                    <div>
                      <p className="crs-text-primary text-sm font-bold text-gray-800">
                        {t(
                          'មានទិន្នន័យខុសក្នុងបញ្ជី',
                          'Errors in Parsed Data'
                        )}
                      </p>
                      <p className="crs-text-secondary text-xs text-gray-500">
                        {importPreview.length} {t('ជួរ', 'rows')}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <span className="crs-badge-emerald bg-emerald-100 text-emerald-800 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border border-transparent">
                        <CheckCircleIcon className="h-4 w-4" />
                        {importPreview.filter((r) => r.isValid).length}{' '}
                        {t('ត្រឹមត្រូវ', 'Valid')}
                      </span>
                      <span
                        className="crs-badge-rose bg-rose-100 text-rose-800 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border border-transparent"
                        title={importPreview
                          .filter((r) => !r.isValid)
                          .map((r) => `ជួរទី ${r.rowIndex}: ${r.errors[0]}`)
                          .join('\n')}
                      >
                        <ExclamationCircleIcon className="h-4 w-4" />
                        {importPreview.filter((r) => !r.isValid).length}{' '}
                        {t('មានកំហុស', 'Error')}
                      </span>
                    </div>
                  </div>
                )}
            </div>

            <div className="crs-modal-bar p-5 border-t border-gray-100 flex justify-end space-x-3 bg-gray-50/50 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowImportModal(false);
                  setImportPreview([]);
                  setSelectedFileName('');
                  setImportError('');
                }}
                className="crs-cancel-btn px-5 py-2.5 text-sm font-bold text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors cursor-pointer"
              >
                {t('បោះបង់', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={
                  isImporting ||
                  importPreview.filter((r) => r.isValid).length === 0
                }
                onClick={handleConfirmImport}
                className="px-5 py-2.5 text-sm font-bold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-md flex items-center gap-2 cursor-pointer"
              >
                {isImporting ? (
                  <ArrowPathIcon className="h-5 w-5 animate-spin" />
                ) : (
                  <DocumentIcon className="h-5 w-5" />
                )}
                {isImporting
                  ? t('កំពុងនាំចូល...', 'Importing...')
                  : `${t('នាំចូលទិន្នន័យ', 'Import Data')} (${importPreview.filter((r) => r.isValid).length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* 7.8. ផ្ទាំង Modal បញ្ជាក់ការលុបមុខវិជ្ជា (Bottom Sheet on Phone)     */}
      {/* ------------------------------------------------------------------ */}
      {showDeleteModal && (
        <div className="fixed inset-0 m-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 md:backdrop-blur-md p-0 sm:p-4 overflow-y-auto">
          <div className="crs-modal-card bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-md p-6 sm:p-8 animate-fadeIn border border-transparent">
            <div className="crs-delete-title flex items-center text-rose-600 mb-5">
              <div className="crs-badge-rose p-2 bg-rose-100 rounded-full mr-3 border border-rose-200">
                <ExclamationTriangleIcon className="h-6 w-6" />
              </div>
              <h3 className="text-xl font-extrabold">
                {t('បញ្ជាក់ការលុប', 'Confirm Deletion')}
              </h3>
            </div>

            <p className="crs-text-secondary text-sm font-medium text-gray-600 mb-4 leading-relaxed">
              {t(
                'តើលោកអ្នកប្រាកដជាចង់លុបមុខវិជ្ជា',
                'Are you sure you want to delete course'
              )}{' '}
              «
              <span className="crs-text-primary font-extrabold text-gray-900">
                {courseToDelete?.course_name}
              </span>
              » {t('នេះមែនទេ?', 'this course?')}
            </p>

            {deleteNotice ? (
              <div className="crs-warning-box mb-6 p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-rose-600 animate-fadeIn">
                <ExclamationCircleIcon className="h-5 w-5 shrink-0 mt-0.5" />
                <p className="text-xs font-bold leading-relaxed">
                  {deleteNotice}
                </p>
              </div>
            ) : (
              <div className="crs-warning-box mb-6 text-rose-500 text-xs font-bold bg-rose-50 p-3 rounded-lg border border-rose-100">
                {t(
                  '* ទិន្នន័យ និងមេរៀនទាំងអស់ដែលជាប់ទាក់ទងនឹងមុខវិជ្ជានេះអាចនឹងបាត់បង់។',
                  '* Data and all lessons related to this course may be lost.'
                )}
              </div>
            )}

            <div className="flex justify-end space-x-3">
              <button
                type="button"
                onClick={() => {
                  setShowDeleteModal(false);
                  setCourseToDelete(null);
                  setDeleteNotice('');
                }}
                disabled={isDeleting}
                className="crs-cancel-btn px-5 py-2.5 text-sm font-bold text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors cursor-pointer disabled:opacity-50"
              >
                {t('បោះបង់', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                disabled={isDeleting}
                className="px-5 py-2.5 text-sm font-bold text-white bg-rose-600 rounded-xl hover:bg-rose-700 transition-colors shadow-md cursor-pointer disabled:opacity-50 inline-flex items-center gap-2"
              >
                {isDeleting && (
                  <ArrowPathIcon className="h-4 w-4 animate-spin" />
                )}
                {isDeleting
                  ? t('កំពុងលុប...', 'Deleting...')
                  : t('លុបចោល', 'Delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 📌 ផ្នែកទី ៨៖ CSS សម្រាប់កំណត់ពណ៌ទម្រង់យប់ (Dark Mode Styling)         */}
      {/* ==================================================================== */}
      <style>{`
        .hide-scrollbar::-webkit-scrollbar { display: none; }
        .hide-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }

        .crs-table-row + .crs-table-row > td {
          border-top: 1px solid #f1f5f9;
        }

        html.dark .crs-page-bg {
          background-color: transparent !important;
        }
        html.dark .crs-surface-card,
        html.dark .crs-dept-card {
          background-color: #1e293b !important;
          border-color: #334155 !important;
        }
        html.dark .crs-dept-card:hover {
          border-color: #3b82f6 !important;
        }
        html.dark .crs-table-bar {
          background-color: #1e293b !important;
          border-color: #334155 !important;
        }
        html.dark .crs-text-primary {
          color: #f8fafc !important;
        }
        html.dark .crs-text-secondary {
          color: #94a3b8 !important;
        }
        html.dark .crs-label {
          color: #cbd5e1 !important;
        }

        html.dark .crs-scroll-arrow {
          background-color: rgba(30, 41, 59, 0.9) !important;
          border-color: #475569 !important;
          color: #e2e8f0 !important;
        }
        html.dark .crs-scroll-arrow:hover {
          background-color: #2563eb !important;
          border-color: #3b82f6 !important;
          color: #ffffff !important;
        }

        html.dark .crs-dept-blue { background-color: rgba(59, 130, 246, 0.15) !important; color: #60a5fa !important; border-color: rgba(59, 130, 246, 0.3) !important; }
        html.dark .crs-dept-emerald { background-color: rgba(16, 185, 129, 0.15) !important; color: #34d399 !important; border-color: rgba(16, 185, 129, 0.3) !important; }
        html.dark .crs-dept-indigo { background-color: rgba(99, 102, 241, 0.15) !important; color: #818cf8 !important; border-color: rgba(99, 102, 241, 0.3) !important; }
        html.dark .crs-dept-amber { background-color: rgba(245, 158, 11, 0.15) !important; color: #fbbf24 !important; border-color: rgba(245, 158, 11, 0.3) !important; }
        html.dark .crs-dept-rose { background-color: rgba(244, 63, 94, 0.15) !important; color: #fb7185 !important; border-color: rgba(244, 63, 94, 0.3) !important; }
        html.dark .crs-dept-purple { background-color: rgba(168, 85, 247, 0.15) !important; color: #c084fc !important; border-color: rgba(168, 85, 247, 0.3) !important; }
        html.dark .crs-dept-cyan { background-color: rgba(6, 182, 212, 0.15) !important; color: #22d3ee !important; border-color: rgba(6, 182, 212, 0.3) !important; }

        html.dark .crs-input {
          background-color: #0f172a !important;
          border-color: #334155 !important;
          color: #f8fafc !important;
          color-scheme: dark;
        }
        html.dark .crs-input::placeholder {
          color: #64748b !important;
        }
        html.dark .crs-input:focus {
          border-color: #6366f1 !important;
          background-color: #0f172a !important;
        }

        html.dark .crs-table-head {
          background-color: #0f172a !important;
          border-color: rgba(51, 65, 85, 0.7) !important;
        }
        html.dark .crs-table-head th {
          color: #94a3b8 !important;
        }
        html.dark .crs-table-body {
          background-color: #1e293b !important;
        }
        html.dark .crs-table-row + .crs-table-row > td {
          border-top: 1px solid rgba(51, 65, 85, 0.55) !important;
        }
        html.dark .crs-table-row:hover {
          background-color: rgba(59, 130, 246, 0.08) !important;
        }

        html.dark .crs-code-pill {
          background-color: #0f172a !important;
          color: #e2e8f0 !important;
          border-color: #334155 !important;
        }
        html.dark .crs-badge-blue {
          background-color: rgba(59, 130, 246, 0.15) !important;
          color: #60a5fa !important;
          border-color: rgba(59, 130, 246, 0.3) !important;
        }
        html.dark .crs-badge-indigo {
          background-color: rgba(99, 102, 241, 0.15) !important;
          color: #818cf8 !important;
          border-color: rgba(99, 102, 241, 0.3) !important;
        }
        html.dark .crs-badge-emerald {
          background-color: rgba(16, 185, 129, 0.15) !important;
          color: #34d399 !important;
          border-color: rgba(16, 185, 129, 0.3) !important;
        }
        html.dark .crs-badge-emerald svg {
          color: #34d399 !important;
        }
        html.dark .crs-badge-amber {
          background-color: rgba(245, 158, 11, 0.15) !important;
          color: #fbbf24 !important;
          border-color: rgba(245, 158, 11, 0.3) !important;
        }
        html.dark .crs-badge-rose {
          background-color: rgba(244, 63, 94, 0.15) !important;
          color: #fb7185 !important;
          border-color: rgba(244, 63, 94, 0.3) !important;
        }
        html.dark .crs-badge-rose svg {
          color: #fb7185 !important;
        }

        html.dark .crs-action-edit {
          color: #818cf8 !important;
        }
        html.dark .crs-action-edit:hover {
          background-color: rgba(99, 102, 241, 0.18) !important;
          border-color: rgba(99, 102, 241, 0.3) !important;
          color: #a5b4fc !important;
        }
        html.dark .crs-action-delete {
          color: #fb7185 !important;
        }
        html.dark .crs-action-delete:hover {
          background-color: rgba(244, 63, 94, 0.18) !important;
          border-color: rgba(244, 63, 94, 0.3) !important;
          color: #fda4af !important;
        }
        html.dark .crs-pagination-bar {
          background-color: rgba(15, 23, 42, 0.6) !important;
          border-color: #334155 !important;
        }
        html.dark .crs-page-btn {
          background-color: #0f172a !important;
          border-color: #334155 !important;
          color: #cbd5e1 !important;
        }
        html.dark .crs-page-btn:hover:not(:disabled) {
          background-color: #334155 !important;
          color: #ffffff !important;
        }

        html.dark .crs-modal-card {
          background-color: #1e293b !important;
          border-color: #334155 !important;
        }
        html.dark .crs-modal-bar {
          background-color: rgba(15, 23, 42, 0.6) !important;
          border-color: #334155 !important;
        }
        html.dark .crs-close-btn,
        html.dark .crs-cancel-btn {
          background-color: #0f172a !important;
          border-color: #334155 !important;
          color: #cbd5e1 !important;
        }
        html.dark .crs-close-btn:hover,
        html.dark .crs-cancel-btn:hover {
          background-color: #334155 !important;
          color: #ffffff !important;
        }
        html.dark .crs-import-info {
          background-color: rgba(16, 185, 129, 0.1) !important;
          border-color: rgba(16, 185, 129, 0.25) !important;
        }
        html.dark .crs-import-title {
          color: #34d399 !important;
        }
        html.dark .crs-import-desc {
          color: #a7f3d0 !important;
        }
        html.dark .crs-template-btn {
          background-color: #0f172a !important;
          border-color: rgba(16, 185, 129, 0.4) !important;
          color: #34d399 !important;
        }
        html.dark .crs-template-btn:hover {
          background-color: rgba(16, 185, 129, 0.2) !important;
        }
        html.dark .crs-dropzone {
          background-color: rgba(16, 185, 129, 0.06) !important;
          border-color: rgba(16, 185, 129, 0.35) !important;
        }
        html.dark .group:hover .crs-dropzone {
          background-color: rgba(16, 185, 129, 0.12) !important;
          border-color: #10b981 !important;
        }
        html.dark .crs-delete-title {
          color: #fb7185 !important;
        }
        html.dark .crs-warning-box {
          background-color: rgba(244, 63, 94, 0.12) !important;
          border-color: rgba(244, 63, 94, 0.25) !important;
          color: #fda4af !important;
        }
      `}</style>
    </div>
  );
};

export default ManageCourses;
