// src/components/teacher/TeacherManageCourses.jsx
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  BookOpenIcon,
  ChartBarIcon,
  BuildingLibraryIcon,
  MagnifyingGlassIcon,
  Squares2X2Icon,
  ListBulletIcon,
  FolderIcon,
  ClipboardDocumentListIcon,
  XMarkIcon,
  DocumentIcon,
  AcademicCapIcon,
} from '@heroicons/react/24/outline';

// ============================================================================
// 📌 ផ្នែកទី១៖ ប្រព័ន្ធផ្ទុកទិន្នន័យតាមគណនីគ្រូម្នាក់ៗ (User-Scoped 0ms Cache)
// ============================================================================
const CACHE_KEY_SHARED_COURSES = 'cached_teacher_courses_list_v6';
const CACHE_KEY_VIEW_MODE = 'teacher_courses_view_mode';
const getTeacherCoursesCacheKey = (uid) => `cached_teacher_courses_list_v8_${uid}`;

// ✅ Global Memory Cache បែងចែកតាម uid របស់គ្រូម្នាក់ៗ
const TEACHER_COURSES_MEM_CACHE = {
  uid: null,
  courses: null,
  lastSyncedAt: 0,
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
    const raw = sessionStorage.getItem(key) || localStorage.getItem(key);
    return raw !== null ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

// ✅ សរសេរ Cache នៅពេល Browser ទំនេរ (Stringify តែ ១ ដងគត់)
const persistTeacherCoursesFast = (uid, coursesData) => {
  runWhenIdle(() => {
    try {
      const str = JSON.stringify(coursesData);
      try {
        sessionStorage.setItem(getTeacherCoursesCacheKey(uid), str);
      } catch {}
      localStorage.setItem(getTeacherCoursesCacheKey(uid), str);
      localStorage.setItem(CACHE_KEY_SHARED_COURSES, str);
      localStorage.setItem('cached_teacher_courses_list', str);
    } catch (e) {
      console.warn('Failed to cache teacher courses:', e);
    }
  });
};

// ✅ អនុគមន៍ចាប់យកអត្តសញ្ញាណគ្រូឱ្យជាក់លាក់តាំងពីវិនាទីដំបូង
const resolveTeacherUid = (contextUser) => {
  if (contextUser) {
    const id =
      contextUser.id ||
      contextUser.user_id ||
      contextUser.teacher?.id ||
      contextUser.email;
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

// ✅ តម្រៀបមុខវិជ្ជាតាមលេខកូដ ឬ ID ពីតូចទៅធំ សម្រាប់ទាញយក Excel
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

// ✅ អនុគមន៍បញ្ជូនសារជូនដំណឹងទៅកាន់រូបកណ្ដឹង (NotificationBell) លើ Navbar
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
      id: `local_crs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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

// ពណ៌លម្អសម្រាប់កាតមុខវិជ្ជានីមួយៗ (គាំទ្រទាំងថ្ងៃ និងយប់យ៉ាងស្រស់ស្អាត)
const CARD_THEMES = [
  {
    bar: 'from-blue-600 to-indigo-600',
    iconClass: 'course-theme-blue',
  },
  {
    bar: 'from-emerald-500 to-teal-600',
    iconClass: 'course-theme-emerald',
  },
  {
    bar: 'from-purple-600 to-indigo-600',
    iconClass: 'course-theme-purple',
  },
  {
    bar: 'from-amber-500 to-orange-500',
    iconClass: 'course-theme-amber',
  },
  {
    bar: 'from-rose-500 to-pink-600',
    iconClass: 'course-theme-rose',
  },
  {
    bar: 'from-cyan-500 to-blue-600',
    iconClass: 'course-theme-cyan',
  },
];

const TeacherManageCourses = () => {
  const { t } = useLanguage();
  const { user, teacher } = useAuth();
  const abortControllerRef = useRef(null);

  // ✅ កំណត់អត្តសញ្ញាណគ្រូបច្ចុប្បន្នឱ្យមានស្ថិរភាពតាំងពីវិនាទីដំបូង
  const currentTeacherId = useMemo(
    () => resolveTeacherUid(user || teacher),
    [user, teacher]
  );

  // បើប្ដូរគណនីគ្រូ ឱ្យសម្អាត RAM Cache ចាស់ចោលភ្លាមៗ
  if (
    TEACHER_COURSES_MEM_CACHE.uid &&
    TEACHER_COURSES_MEM_CACHE.uid !== currentTeacherId
  ) {
    TEACHER_COURSES_MEM_CACHE.courses = null;
    TEACHER_COURSES_MEM_CACHE.lastSyncedAt = 0;
  }
  TEACHER_COURSES_MEM_CACHE.uid = currentTeacherId;

  // ✅ ១. អានពី Cache ភ្លាមៗក្នុង 0 វិនាទី
  const [courses, setCourses] = useState(() => {
    if (Array.isArray(TEACHER_COURSES_MEM_CACHE.courses)) {
      return TEACHER_COURSES_MEM_CACHE.courses;
    }
    const fromUserKey = readStorageJson(
      getTeacherCoursesCacheKey(currentTeacherId),
      null
    );
    if (Array.isArray(fromUserKey)) {
      TEACHER_COURSES_MEM_CACHE.courses = fromUserKey;
      return fromUserKey;
    }
    const fallback = readStorageJson(CACHE_KEY_SHARED_COURSES, []);
    return Array.isArray(fallback) ? fallback : [];
  });

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDept, setSelectedDept] = useState('all');

  // State សម្រាប់ប្តូរទម្រង់បង្ហាញ (grid = កាត, list = តារាង)
  const [viewMode, setViewMode] = useState(() => {
    try {
      return localStorage.getItem(CACHE_KEY_VIEW_MODE) || 'grid';
    } catch {
      return 'grid';
    }
  });

  const handleViewModeChange = (mode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(CACHE_KEY_VIEW_MODE, mode);
    } catch {}
  };

  // ============================================================================
  // 📌 ផ្នែកទី២៖ ធ្វើបច្ចុប្បន្នភាពទិន្នន័យមុខវិជ្ជាដោយមិនរាំងស្ទះ UI (30s Cache TTL)
  // ============================================================================
  const fetchCourses = useCallback(
    async (forceRefresh = false) => {
      const now = Date.now();
      const cachedForUser =
        TEACHER_COURSES_MEM_CACHE.courses !== null
          ? TEACHER_COURSES_MEM_CACHE.courses
          : readStorageJson(getTeacherCoursesCacheKey(currentTeacherId), null);

      if (!forceRefresh && Array.isArray(cachedForUser)) {
        setCourses(cachedForUser);
        TEACHER_COURSES_MEM_CACHE.courses = cachedForUser;

        if (
          TEACHER_COURSES_MEM_CACHE.uid === currentTeacherId &&
          cachedForUser.length > 0 &&
          now - TEACHER_COURSES_MEM_CACHE.lastSyncedAt < 10000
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
        const response = await api.get('/teacher/courses', {
          signal: controller.signal,
        });
        if (controller.signal.aborted || response.data?.error_debug) {
      return;
    }
        const rawData = response.data?.data ?? response.data ?? [];
        const coursesData = Array.isArray(rawData)
          ? rawData
          : Array.isArray(rawData?.data)
          ? rawData.data
          : [];

        const hasChanged =
          JSON.stringify(TEACHER_COURSES_MEM_CACHE.courses) !==
          JSON.stringify(coursesData);

        TEACHER_COURSES_MEM_CACHE.uid = currentTeacherId;
        TEACHER_COURSES_MEM_CACHE.lastSyncedAt = Date.now();

        if (hasChanged) {
          TEACHER_COURSES_MEM_CACHE.courses = coursesData;
          setCourses(coursesData);
          persistTeacherCoursesFast(currentTeacherId, coursesData);
        }
      } catch (error) {
        if (error.name === 'CanceledError' || error.code === 'ERR_CANCELED') {
          return;
        }
        console.error('Error fetching courses:', error);
      }
    },
    [currentTeacherId]
  );

  useEffect(() => {
    setSelectedDept('all');
    setSearchTerm('');
    fetchCourses(false);

    const handleVisibilityOrFocus = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - TEACHER_COURSES_MEM_CACHE.lastSyncedAt > 5000
      ) {
        fetchCourses(true);
      }
    };

    const syncInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchCourses(true);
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
  }, [fetchCourses]);

  // ============================================================================
  // 📌 ផ្នែកទី៣៖ ការច្រោះទិន្នន័យតាមដេប៉ាតឺម៉ង់ និងការនាំចេញឯកសារ Excel (.xlsx)
  // ============================================================================
  const departmentFilters = useMemo(() => {
    const map = new Map();
    (courses || []).forEach((c) => {
      const deptId = c.department_id || c.department?.id;
      const deptName = c.department?.department_name || c.department?.name;
      if (deptId && deptName) {
        if (!map.has(deptId)) {
          map.set(deptId, {
            department_id: deptId,
            department_name: deptName,
            course_count: 0,
          });
        }
        map.get(deptId).course_count += 1;
      }
    });
    return Array.from(map.values());
  }, [courses]);

  const filteredCourses = useMemo(() => {
    return (courses || []).filter((course) => {
      const deptId = course.department_id || course.department?.id;
      const matchesDept =
        selectedDept === 'all' || String(deptId) === String(selectedDept);

      const q = searchTerm.toLowerCase().trim();
      if (!q) return matchesDept;

      const nameMatch = course.course_name?.toLowerCase().includes(q);
      const codeMatch = course.course_code?.toLowerCase().includes(q);
      const descMatch = course.description?.toLowerCase().includes(q);
      const deptNameMatch = (
        course.department?.department_name ||
        course.department?.name ||
        ''
      )
        .toLowerCase()
        .includes(q);

      return matchesDept && (nameMatch || codeMatch || descMatch || deptNameMatch);
    });
  }, [courses, selectedDept, searchTerm]);

  // ✅ Dynamic Import xlsx-js-style តែពេលចុច Export ប៉ុណ្ណោះ (ជួយឱ្យទំព័របើកលឿនជាងមុន)
  const handleExportExcel = async () => {
    if (filteredCourses.length === 0) {
      return;
    }

    const { default: XLSX } = await import('xlsx-js-style');
    const sortedCourses = sortCoursesOldestFirst(filteredCourses);

    const exportData = sortedCourses.map((course, idx) => ({
      'ល.រ': idx + 1,
      'កូដមុខវិជ្ជា': course.course_code || '—',
      'ឈ្មោះមុខវិជ្ជា': course.course_name || '—',
      'ដេប៉ាតឺម៉ង់':
        course.department?.department_name || course.department?.name || '—',
      'ចំនួនក្រេឌីត': course.credit ?? 3,
      'ការពិពណ៌នា': course.description || '—',
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    if (worksheet['!ref']) {
      const range = XLSX.utils.decode_range(worksheet['!ref']);

      for (let R = range.s.r; R <= range.e.r; ++R) {
        for (let C = range.s.c; C <= range.e.c; ++C) {
          const cellAddress = XLSX.utils.encode_cell({ r: R, c: C });
          if (!worksheet[cellAddress]) {
            worksheet[cellAddress] = { t: 's', v: '' };
          }
          const isHeader = R === 0;
          const isTextCol = !isHeader && C === 1;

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
              horizontal: isHeader || C === 0 || C === 4 ? 'center' : 'left',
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

      const rows = [];
      for (let R = range.s.r; R <= range.e.r; ++R) {
        rows.push({ hpt: R === 0 ? 28 : 22 });
      }
      worksheet['!rows'] = rows;
    }

    worksheet['!cols'] = [
      { wch: 8 },
      { wch: 16 },
      { wch: 28 },
      { wch: 26 },
      { wch: 14 },
      { wch: 38 },
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Teaching_Courses');
    XLSX.writeFile(
      workbook,
      `My_Teaching_Courses_${new Date().toISOString().slice(0, 10)}.xlsx`
    );

    pushLocalNotification({
      titleKm: 'បាននាំចេញបញ្ជីមុខវិជ្ជាបង្រៀនទៅ Excel',
      titleEn: 'Teaching Courses Exported to Excel',
      descKm: `បញ្ជីមុខវិជ្ជាបង្រៀនចំនួន ${sortedCourses.length} មុខវិជ្ជា ត្រូវបានទាញយកជា Excel ជោគជ័យ។`,
      descEn: `Exported ${sortedCourses.length} teaching courses to Excel.`,
      category: 'export',
      link: '/courses',
    });
  };

  return (
    <div className="tc-page-bg px-3 py-4 sm:p-5 lg:p-6 max-w-7xl mx-auto bg-gray-50 min-h-screen space-y-5 sm:space-y-6 animate-fadeIn pb-28 md:pb-12">
      
      {/* ================================================================== */}
      {/* 📌 1. HEADER BANNER (Adaptive Phone / Tablet / iPad / Desktop)      */}
      {/* ================================================================== */}
      <div className="relative overflow-hidden rounded-2xl sm:rounded-[1.5rem] bg-gradient-to-r from-blue-950 via-blue-900 to-indigo-950 text-white p-5 sm:p-7 lg:p-8 shadow-xl border border-blue-900">
        {/* ✅ លាក់ Blur ធំៗលើទូរស័ព្ទដើម្បីកុំឱ្យធ្លាក់ FPS ពេលអូស */}
        <div className="hidden md:block absolute top-0 right-0 w-64 h-64 bg-yellow-500/5 rounded-full blur-3xl pointer-events-none"></div>
        <div className="hidden md:block absolute -bottom-10 -left-10 w-48 h-48 bg-blue-500/10 rounded-full blur-2xl pointer-events-none"></div>
        
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6">
          <div className="space-y-2 sm:space-y-3 min-w-0">
            <h1 className="text-xl sm:text-2xl md:text-[26px] lg:text-3xl font-extrabold tracking-tight flex items-center gap-3">
              <div className="p-2.5 sm:p-3 bg-white/15 md:bg-white/10 md:backdrop-blur-md rounded-xl border border-white/20 shrink-0">
                <BookOpenIcon className="h-6 w-6 sm:h-7 sm:w-7 lg:h-8 lg:w-8 text-yellow-400" />
              </div>
              <span className="truncate">{t('បញ្ជីមុខវិជ្ជាបង្រៀន', 'Teaching Courses List')}</span>
            </h1>
            <p className="text-blue-200/80 text-xs sm:text-sm max-w-2xl font-medium leading-relaxed">
              {t(
                'ពិនិត្យមើលបញ្ជីមុខវិជ្ជា ក្រេឌីត និងដេប៉ាតឺម៉ង់ដែលលោកគ្រូ/អ្នកគ្រូត្រូវបានចាត់តាំងឱ្យបង្រៀន។',
                'View your assigned teaching courses, credits, and departments.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 shrink-0">
            <span className="inline-flex items-center gap-2 px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-xl bg-white/15 md:bg-white/10 md:backdrop-blur-md border border-white/15 text-xs sm:text-sm font-extrabold text-yellow-300">
              <AcademicCapIcon className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
              <span>
                {courses.length} {t('មុខវិជ្ជាសរុប', 'Total Courses')}
              </span>
            </span>

            {filteredCourses.length > 0 && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center justify-center px-4 py-2.5 sm:px-5 sm:py-3 bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold rounded-xl shadow-lg transition-all hover:-translate-y-0.5 cursor-pointer"
              >
                <DocumentIcon className="h-4 w-4 sm:h-5 sm:w-5 mr-1.5 sm:mr-2 shrink-0" />
                <span>{t('នាំចេញ Excel', 'Export Excel')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ================================================================== */}
      {/* 📌 2. SEARCH BAR, DEPARTMENT PILLS & VIEW SWITCHER                 */}
      {/* ================================================================== */}
      <div className="tc-surface-card bg-white rounded-2xl border border-gray-100 shadow-sm p-3.5 sm:p-4 space-y-3.5 sm:space-y-4">
        <div className="flex flex-col md:flex-row gap-3.5 sm:gap-4 items-center justify-between">
          {/* Search Input */}
          <div className="relative w-full md:max-w-md">
            <MagnifyingGlassIcon className="absolute left-3.5 sm:left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
            <input
              type="text"
              placeholder={t(
                'ស្វែងរកឈ្មោះមុខវិជ្ជា ឬកូដមុខវិជ្ជា...',
                'Search course name or code...'
              )}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="tc-input w-full pl-10 sm:pl-11 pr-10 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 bg-gray-50/50 hover:bg-gray-50 focus:bg-white font-medium text-gray-800 transition-colors shadow-2xs"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-1 rounded-lg cursor-pointer"
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* View Mode Toggle (Grid Cards vs Table List) */}
          <div className="flex items-center justify-between md:justify-end w-full md:w-auto gap-3">
            <span className="tc-text-secondary text-xs font-bold text-gray-500">
              {t('បង្ហាញ៖', 'Showing:')}{' '}
              <strong className="text-blue-600 dark:text-blue-400">
                {filteredCourses.length}
              </strong>{' '}
              {t('មុខវិជ្ជា', 'Courses')}
            </span>
            <div className="course-view-switcher inline-flex items-center p-1 bg-gray-100 rounded-xl border border-gray-200">
              <button
                type="button"
                onClick={() => handleViewModeChange('grid')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                  viewMode === 'grid'
                    ? 'course-view-btn-active bg-white text-blue-600 shadow-xs'
                    : 'course-view-btn-inactive text-gray-500 hover:text-gray-800'
                }`}
              >
                <Squares2X2Icon className="h-4 w-4" />
                <span>{t('កាត', 'Cards')}</span>
              </button>
              <button
                type="button"
                onClick={() => handleViewModeChange('list')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                  viewMode === 'list'
                    ? 'course-view-btn-active bg-white text-blue-600 shadow-xs'
                    : 'course-view-btn-inactive text-gray-500 hover:text-gray-800'
                }`}
              >
                <ListBulletIcon className="h-4 w-4" />
                <span>{t('តារាង', 'Table')}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Interactive Department Filter Pills */}
        {departmentFilters.length > 0 && (
          <div className="tc-divider pt-3 border-t border-gray-100 flex flex-nowrap md:flex-wrap items-center gap-2 overflow-x-auto hide-scrollbar pb-1">
            <span className="tc-text-secondary text-xs font-bold text-gray-500 flex items-center gap-1.5 shrink-0 mr-1">
              <BuildingLibraryIcon className="h-4 w-4 text-gray-400" />
              {t('ដេប៉ាតឺម៉ង់៖', 'Departments:')}
            </span>
            <button
              type="button"
              onClick={() => setSelectedDept('all')}
              className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                selectedDept === 'all'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'course-dept-pill bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100'
              }`}
            >
              {t('ទាំងអស់', 'All')} ({courses.length})
            </button>

            {departmentFilters.map((dept) => {
              const isSelected =
                String(selectedDept) === String(dept.department_id);
              return (
                <button
                  key={dept.department_id}
                  type="button"
                  onClick={() => setSelectedDept(dept.department_id)}
                  className={`shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'course-dept-pill bg-blue-50/70 text-blue-800 border-blue-100 hover:bg-blue-100/70'
                  }`}
                >
                  <span>{dept.department_name}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-blue-600 text-white'
                    }`}
                  >
                    {dept.course_count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ================================================================== */}
      {/* 📌 3. MAIN CONTENT AREA (Empty State / Cards / Table)              */}
      {/* ================================================================== */}
      {filteredCourses.length === 0 ? (
        <div className="tc-surface-card bg-white rounded-2xl sm:rounded-3xl border border-gray-200 shadow-sm px-6 py-16 text-center">
          <div className="flex flex-col items-center">
            <BookOpenIcon className="h-16 w-16 text-gray-300 mb-3" />
            <p className="tc-text-primary font-extrabold text-gray-700 text-base">
              {searchTerm || selectedDept !== 'all'
                ? t('មិនឃើញមុខវិជ្ជាតាមការស្វែងរកទេ', 'No matching courses found')
                : t('មិនទាន់មានមុខវិជ្ជានៅឡើយទេ', 'No courses assigned yet')}
            </p>
            <p className="tc-text-secondary text-sm text-gray-400 mt-1">
              {searchTerm || selectedDept !== 'all'
                ? t(
                    'សូមសាកល្បងប្តូរពាក្យស្វែងរក ឬជ្រើសរើសដេប៉ាតឺម៉ង់ផ្សេង',
                    'Try changing your search keyword or department filter'
                  )
                : t(
                    'រង់ចាំការចាត់តាំងពីអ្នកគ្រប់គ្រងប្រព័ន្ធ',
                    'Waiting for assignment from administrator'
                  )}
            </p>
          </div>
        </div>
      ) : viewMode === 'grid' ? (
        /* ==============================================================
           OPTION A: MODERN COURSE CARDS GRID
           (1 Col on Phone, 2 Cols on Tablet/iPad, 3 Cols on Laptop/Desktop)
        =============================================================== */
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5 lg:gap-6">
          {filteredCourses.map((course, index) => {
            const theme = CARD_THEMES[index % CARD_THEMES.length];
            const deptName =
              course.department?.department_name ||
              course.department?.name ||
              t('ទូទៅ', 'General');

            return (
              <div
                key={course.id}
                className="course-card bg-white rounded-2xl sm:rounded-3xl border border-gray-200/80 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-200 flex flex-col justify-between overflow-hidden group"
              >
                <div>
                  <div
                    className={`h-2 w-full bg-gradient-to-r ${theme.bar}`}
                  />

                  <div className="p-4 sm:p-5 lg:p-6">
                    {/* Top Row: Icon + Course Code & Credit Badge */}
                    <div className="flex items-center justify-between gap-3 mb-3.5 sm:mb-4">
                      <div
                        className={`course-icon-box ${theme.iconClass} h-11 w-11 sm:h-12 sm:w-12 rounded-2xl border flex items-center justify-center shrink-0 shadow-2xs`}
                      >
                        <BookOpenIcon className="h-5 w-5 sm:h-6 sm:w-6" />
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
                        <span className="course-code-badge text-xs font-extrabold px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg border">
                          {course.course_code}
                        </span>
                        <span className="course-credit-badge inline-flex items-center px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg text-xs font-extrabold border">
                          {course.credit}{' '}
                          <span className="ml-1">
                            {t('ក្រេឌីត', 'Credits')}
                          </span>
                        </span>
                      </div>
                    </div>

                    {/* Course Title & Description */}
                    <h3 className="tc-text-primary text-base sm:text-lg font-extrabold text-gray-900 group-hover:text-blue-500 transition-colors line-clamp-1 leading-snug">
                      {course.course_name}
                    </h3>
                    <p className="tc-text-secondary text-xs font-medium text-gray-500 mt-1.5 line-clamp-2 min-h-[34px] leading-relaxed">
                      {course.description ||
                        t('គ្មានការពិពណ៌នា', 'No description')}
                    </p>

                    {/* Department Tag */}
                    <div className="tc-divider mt-3.5 sm:mt-4 pt-3.5 sm:pt-4 border-t border-gray-100 flex items-center gap-2">
                      <BuildingLibraryIcon className="h-4 w-4 text-gray-400 shrink-0" />
                      <span className="tc-text-secondary text-xs font-bold text-gray-700 truncate">
                        {deptName}
                      </span>
                    </div>
                  </div>
                </div>

                {/* ✅ Card Footer: បង្ហាញផ្លាកធម្មតា មិនឱ្យចុចបាន (Static Badges) */}
                <div className="course-card-footer px-4 sm:px-5 lg:px-6 py-3 sm:py-4 bg-gray-50/50 border-t border-gray-100 grid grid-cols-3 gap-2 sm:gap-2.5">
                  <span className="course-static-badge flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-white text-gray-700 border border-gray-200/80 text-[11px] font-extrabold shadow-2xs cursor-default select-none">
                    <FolderIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-blue-500 shrink-0" />
                    <span className="truncate">{t('មេរៀន', 'Lessons')}</span>
                  </span>
                  <span className="course-static-badge flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-white text-gray-700 border border-gray-200/80 text-[11px] font-extrabold shadow-2xs cursor-default select-none">
                    <ClipboardDocumentListIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-emerald-500 shrink-0" />
                    <span className="truncate">{t('វត្តមាន', 'Attendance')}</span>
                  </span>
                  <span className="course-static-badge flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-white text-gray-700 border border-gray-200/80 text-[11px] font-extrabold shadow-2xs cursor-default select-none">
                    <ChartBarIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-purple-500 shrink-0" />
                    <span className="truncate">{t('ពិន្ទុ', 'Grades')}</span>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* ==============================================================
           OPTION B: CLEAN TABLE VIEW (Table on iPad/Laptop/Desktop, Compact List on Phone)
        =============================================================== */
        <>
          {/* 💻 iPad, Laptop & Desktop Table (`hidden md:block`) */}
          <div className="tc-surface-card hidden md:block bg-white rounded-[1.5rem] lg:rounded-3xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto hide-scrollbar">
              <table className="min-w-full border-collapse">
                <thead className="tc-table-head bg-gray-50 border-b border-gray-100">
                  <tr>
                    <th className="px-5 lg:px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider w-14 whitespace-nowrap">
                      {t('ល.រ', 'No')}
                    </th>
                    <th className="px-5 lg:px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap tc-sticky-cell sticky left-0 bg-gray-50 z-20">
                      {t('មុខវិជ្ជា', 'Course')}
                    </th>
                    <th className="px-5 lg:px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                      {t('កូដមុខវិជ្ជា', 'Course Code')}
                    </th>
                    <th className="px-5 lg:px-6 py-4 text-left text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                      {t('ដេប៉ាតឺម៉ង់', 'Department')}
                    </th>
                    <th className="px-5 lg:px-6 py-4 text-center text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                      {t('ក្រេឌីត', 'Credits')}
                    </th>
                    <th className="px-5 lg:px-6 py-4 text-center text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap">
                      {t('ផ្នែកគ្រប់គ្រង', 'Modules')}
                    </th>
                  </tr>
                </thead>
                <tbody className="tc-table-body bg-white">
                  {filteredCourses.map((course, index) => {
                    const theme = CARD_THEMES[index % CARD_THEMES.length];
                    return (
                      <tr
                        key={course.id}
                        className="tc-table-row hover:bg-blue-50/30 transition-colors group"
                      >
                        <td className="tc-text-secondary px-5 lg:px-6 py-4 whitespace-nowrap text-sm font-bold text-gray-400">
                          {index + 1}
                        </td>
                        <td className="px-5 lg:px-6 py-4 tc-sticky-cell tc-sticky-cell sticky left-0 bg-white z-10">
                          <div className="flex items-center gap-3.5">
                            <div
                              className={`course-icon-box ${theme.iconClass} h-10 w-10 rounded-xl flex items-center justify-center font-medium text-sm border shadow-2xs shrink-0 transition-colors`}
                            >
                              <BookOpenIcon className="h-5 w-5" />
                            </div>
                            <div className="min-w-0">
                              <div className="tc-text-primary text-sm font-extrabold text-gray-900 group-hover:text-blue-500 transition-colors">
                                {course.course_name}
                              </div>
                              <div className="tc-text-secondary text-[11px] font-medium text-gray-400 mt-0.5 line-clamp-1 max-w-xs lg:max-w-md">
                                {course.description ||
                                  t(
                                    'គ្មានការពិពណ៌នា',
                                    'No description available'
                                  )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 lg:px-6 py-4 whitespace-nowrap">
                          <span className="course-code-badge text-xs font-extrabold px-3 py-1.5 rounded-lg border">
                            {course.course_code}
                          </span>
                        </td>
                        <td className="px-5 lg:px-6 py-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <BuildingLibraryIcon className="h-4 w-4 text-gray-400 shrink-0" />
                            <span className="tc-text-secondary text-sm font-bold text-gray-700">
                              {course.department?.department_name ||
                                course.department?.name ||
                                '—'}
                            </span>
                          </div>
                        </td>
                        <td className="px-5 lg:px-6 py-4 whitespace-nowrap text-center">
                          <span className="course-credit-badge inline-flex items-center px-3.5 py-1.5 rounded-xl text-xs font-extrabold border">
                            {course.credit} {t('ក្រេឌីត', 'Credits')}
                          </span>
                        </td>
                        <td className="px-5 lg:px-6 py-4 whitespace-nowrap text-center">
                          <div className="inline-flex items-center gap-2">
                            <span className="course-static-badge inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-gray-700 text-xs font-bold border border-gray-200 cursor-default select-none">
                              <FolderIcon className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                              {t('មេរៀន', 'Lessons')}
                            </span>
                            <span className="course-static-badge inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-gray-700 text-xs font-bold border border-gray-200 cursor-default select-none">
                              <ClipboardDocumentListIcon className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                              {t('វត្តមាន', 'Attendance')}
                            </span>
                            <span className="course-static-badge inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-gray-700 text-xs font-bold border border-gray-200 cursor-default select-none">
                              <ChartBarIcon className="h-3.5 w-3.5 text-purple-500 shrink-0" />
                              {t('ពិន្ទុ', 'Grades')}
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 📱 Mobile Compact List View (`md:hidden`) */}
          <div className="md:hidden space-y-2.5">
            {filteredCourses.map((course, index) => {
              const theme = CARD_THEMES[index % CARD_THEMES.length];
              const deptName =
                course.department?.department_name ||
                course.department?.name ||
                '—';
              return (
                <div
                  key={`mob-list-${course.id}`}
                  className="tc-surface-card bg-white rounded-2xl border border-gray-200/80 p-3.5 shadow-xs flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className={`course-icon-box ${theme.iconClass} h-10 w-10 rounded-xl flex items-center justify-center border shrink-0`}
                    >
                      <BookOpenIcon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="tc-text-primary text-sm font-extrabold text-gray-900 truncate">
                        {course.course_name}
                      </h4>
                      <p className="tc-text-secondary text-[11px] font-bold text-gray-500 truncate mt-0.5">
                        {deptName}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="course-code-badge text-[10px] font-extrabold px-2 py-0.5 rounded-md border">
                      {course.course_code}
                    </span>
                    <span className="course-credit-badge text-[10px] font-extrabold px-2 py-0.5 rounded-md border">
                      {course.credit} {t('ក្រេឌីត', 'Cr')}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* ================================================================== */}
      {/* 📌 4. CSS សម្រាប់កំណត់ពណ៌កាត ប៊ូតុង តារាង និងទម្រង់យប់ (DARK MODE)     */}
      {/* ================================================================== */}
      <style>{`
        .hide-scrollbar::-webkit-scrollbar {
          display: none;
        }
        .hide-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        /* Light mode subtle row dividers */
        .tc-table-row + .tc-table-row > td {
          border-top: 1px solid #f1f5f9;
        }

        /* ទម្រង់ថ្ងៃ (Light Mode Defaults) */
        .course-code-badge {
          background-color: #f1f5f9;
          color: #334155;
          border-color: #e2e8f0;
        }
        .course-credit-badge {
          background-color: #fffbeb;
          color: #b45309;
          border-color: #fde68a;
        }
        .course-theme-blue { background-color: #eff6ff; color: #2563eb; border-color: #dbeafe; }
        .course-theme-emerald { background-color: #ecfdf5; color: #059669; border-color: #d1fae5; }
        .course-theme-purple { background-color: #faf5ff; color: #9333ea; border-color: #f3e8ff; }
        .course-theme-amber { background-color: #fffbeb; color: #d97706; border-color: #fef3c7; }
        .course-theme-rose { background-color: #fff1f2; color: #e11d48; border-color: #ffe4e6; }
        .course-theme-cyan { background-color: #ecfeff; color: #0891b2; border-color: #cffafe; }

        /* ទម្រង់យប់ (Dark Mode Overrides) */
        html.dark .tc-page-bg {
          background-color: transparent !important;
        }
        html.dark .tc-surface-card,
        html.dark .course-card {
          background-color: #1e293b !important;
          border-color: #334155 !important;
        }
        html.dark .tc-text-primary {
          color: #f8fafc !important;
        }
        html.dark .tc-text-secondary {
          color: #94a3b8 !important;
        }
        html.dark .tc-divider {
          border-color: #334155 !important;
        }
        html.dark .tc-input {
          background-color: #0f172a !important;
          border-color: #334155 !important;
          color: #f8fafc !important;
        }
        html.dark .tc-input::placeholder {
          color: #64748b !important;
        }
        html.dark .tc-table-head {
          background-color: #0f172a !important;
          border-color: rgba(51, 65, 85, 0.7) !important;
        }
        html.dark .tc-table-head th {
          color: #94a3b8 !important;
        }
        html.dark .tc-table-body {
          background-color: #1e293b !important;
        }
        html.dark .tc-table-row + .tc-table-row > td {
          border-top: 1px solid rgba(51, 65, 85, 0.55) !important;
        }
        html.dark .tc-table-row:hover {
          background-color: rgba(59, 130, 246, 0.08) !important;
        }
        html.dark .course-view-switcher {
          background-color: #0f172a !important;
          border-color: #334155 !important;
        }
        html.dark .course-view-btn-active {
          background-color: #2563eb !important;
          color: #ffffff !important;
        }
        html.dark .course-view-btn-inactive {
          color: #94a3b8 !important;
        }
        html.dark .course-view-btn-inactive:hover {
          color: #f8fafc !important;
        }
        html.dark .course-dept-pill {
          background-color: #0f172a !important;
          color: #cbd5e1 !important;
          border-color: #334155 !important;
        }
        html.dark .course-dept-pill:hover {
          border-color: #3b82f6 !important;
          color: #60a5fa !important;
        }
        html.dark .course-card-footer {
          background-color: rgba(15, 23, 42, 0.55) !important;
          border-color: #334155 !important;
        }
        html.dark .course-code-badge {
          background-color: #0f172a !important;
          color: #e2e8f0 !important;
          border-color: #334155 !important;
        }
        html.dark .course-credit-badge {
          background-color: rgba(245, 158, 11, 0.15) !important;
          color: #fbbf24 !important;
          border-color: rgba(245, 158, 11, 0.3) !important;
        }
        html.dark .course-theme-blue { background-color: rgba(59, 130, 246, 0.15) !important; color: #60a5fa !important; border-color: rgba(59, 130, 246, 0.3) !important; }
        html.dark .course-theme-emerald { background-color: rgba(16, 185, 129, 0.15) !important; color: #34d399 !important; border-color: rgba(16, 185, 129, 0.3) !important; }
        html.dark .course-theme-purple { background-color: rgba(168, 85, 247, 0.15) !important; color: #c084fc !important; border-color: rgba(168, 85, 247, 0.3) !important; }
        html.dark .course-theme-amber { background-color: rgba(245, 158, 11, 0.15) !important; color: #fbbf24 !important; border-color: rgba(245, 158, 11, 0.3) !important; }
        html.dark .course-theme-rose { background-color: rgba(244, 63, 94, 0.15) !important; color: #fb7185 !important; border-color: rgba(244, 63, 94, 0.3) !important; }
        html.dark .course-theme-cyan { background-color: rgba(6, 182, 212, 0.15) !important; color: #22d3ee !important; border-color: rgba(6, 182, 212, 0.3) !important; }
        html.dark .tc-sticky-cell {
          background-color: #1e293b !important;
        }
        html.dark .tc-table-head .tc-sticky-cell {
          background-color: #0f172a !important;
        }
        html.dark .course-static-badge {
          background-color: #0f172a !important;
          color: #cbd5e1 !important;
          border-color: #334155 !important;
        }
      `}</style>
    </div>
  );
};

export default TeacherManageCourses;