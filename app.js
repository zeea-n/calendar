(function() {
  'use strict';

  /* ==================== Constants & State ==================== */
  const HOUR_HEIGHT = 39; // CSS --hour-height와 동일 (한 화면 약 15시간 표시)
  const WEEKDAYS_FULL = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  const WEEKDAYS_SHORT = ['일', '월', '화', '수', '목', '금', '토'];
  const IS_GAS = typeof google !== 'undefined' && google.script && google.script.run;

  const state = {
    view: 'daily', // 'daily' | 'three' | 'monthly' | 'yearly' | 'cycle'
    selectedDate: toDateStr(new Date()),
    monthlyYear: new Date().getFullYear(),
    monthlyMonth: new Date().getMonth(), // 0-11
    monthlyMode: 'all', // '0' | '3' | 'all'
    yearlyYear: new Date().getFullYear(),
    showYearlyPlans: true,
    showCycleOverlay: true,
    showEarlyHours: localStorage.getItem('my_cal_show_early_hours') === 'true',
    darkMode: localStorage.getItem('my_cal_dark_mode') === 'true',
    isInteractingWithItem: false,
    items: [],
    cycles: [],
    yearlyPlans: [],
    settings: {
      eventCategories: [
        { id: 'ev1', name: 'Work',          color: '#E6E3F7', allDayColor: '#F9F6FB' },
        { id: 'ev2', name: 'Study-언이',    color: '#CFE6FF', allDayColor: '#F7FAFE' },
        { id: 'ev3', name: 'Study-추논',    color: '#CFE6FF', allDayColor: '#F7FAFE' },
        { id: 'ev4', name: 'Study-독서',    color: '#CFE6FF', allDayColor: '#F7FAFE' },
        { id: 'ev5', name: 'Recharge',      color: '#FDEE9F', allDayColor: '#FEFBE6' },
        { id: 'ev6', name: 'Routine',       color: '#A9A6A9', allDayColor: '#E6E6E8' },
        { id: 'ev7', name: 'Appt',          color: '#BCCFC9', allDayColor: '#EBF1E7' },
        { id: 'ev8', name: 'Important',     color: '#F9A0B7', allDayColor: '#F8E5E5' },
        { id: 'ev9', name: 'Leave+Holiday', color: '#FFBE98', allDayColor: '#F8EDEB' }
      ],
      taskCategories: [
        { id: 'tk1', name: 'Work' },
        { id: 'tk2', name: 'Study' },
        { id: 'tk3', name: 'Recharge' },
        { id: 'tk4', name: 'Routine' },
        { id: 'tk5', name: 'To do' }
      ],
      defaultMonthlyMode: 'all',
      scrollStartHour: 7
    },
    telegram: {
      configured: false,
      botTokenMasked: '',
      chatId: '',
      triggerActive: false
    },
    hiddenCategories: new Set(),
    editingItem: null,
    editingYearlyPlan: null,
    editingCycle: null
  };

  const YEARLY_SWATCHES = [
    '#EBF1E7', '#F9F6FB', '#F7FAFE', '#FEFBE6',
    '#E6E6E8', '#F8E5E5', '#F8EDEB', '#E6E3F7', '#CFE6FF'
  ];

  /* ==================== DOM Elements ==================== */
  const $ = (id) => document.getElementById(id);

  /* ==================== Utility Functions ==================== */
  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toDateStr(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseDateStr(str) {
    const parts = (str || '').split('-').map(Number);
    return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
  }

  function addDays(dateStr, delta) {
    const d = parseDateStr(dateStr);
    d.setDate(d.getDate() + delta);
    return toDateStr(d);
  }

  function timeToMins(t) {
    if (!t) return null;
    const parts = t.split(':').map(Number);
    if (parts.length < 2 || isNaN(parts[0]) || isNaN(parts[1])) return null;
    return parts[0] * 60 + parts[1];
  }

  function minsToTime(mins) {
    const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(mins)));
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return pad2(h) + ':' + pad2(m);
  }

  function shiftTimeMins(timeStr, deltaMins) {
    const m = timeToMins(timeStr);
    if (m === null) return '08:50';
    return minsToTime(Math.max(0, m + deltaMins));
  }

  function formatKoreanTime(t) {
    const mins = timeToMins(t);
    if (mins === null) return '';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    const period = h < 12 ? '오전' : '오후';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return period + ' ' + h12 + ':' + pad2(m);
  }

  function formatDuration(startT, endT) {
    const s = timeToMins(startT);
    const e = timeToMins(endT);
    if (s === null || e === null || e <= s) return '';
    const diff = e - s;
    if (diff < 60) return diff + 'min';
    if (diff % 60 === 0) return (diff / 60) + 'hr';
    if (diff % 30 === 0) return (diff / 60).toFixed(1) + 'hr';
    const hrs = Math.floor(diff / 60);
    const rem = diff % 60;
    return hrs + 'hr ' + rem + 'min';
  }

  function formatTimeRangeWithDuration(startT, endT) {
    const sStr = formatKoreanTime(startT);
    const eStr = formatKoreanTime(endT);
    const dur = formatDuration(startT, endT);
    if (sStr && eStr) {
      return sStr + ' - ' + eStr + (dur ? ' (' + dur + ')' : '');
    }
    return sStr;
  }

  function formatCompletedTimestamp(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const wd = WEEKDAYS_SHORT[d.getDay()];
    const tStr = formatKoreanTime(pad2(d.getHours()) + ':' + pad2(d.getMinutes()));
    return y + '년 ' + m + '월 ' + day + '일 ' + wd + ' ' + tStr;
  }

  function hexToRgba(hex, alpha) {
    let c = (hex || '#4A5568').replace('#', '');
    if (c.length === 3) {
      c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    }
    const num = parseInt(c, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  function getContrastTextColor(hex) {
    let c = (hex || '#CBD5E0').replace('#', '');
    if (c.length === 3) c = c[0]+c[0]+c[1]+c[1]+c[2]+c[2];
    const num = parseInt(c, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.62 ? '#1f2328' : '#ffffff';
  }

  function getEventCategory(catId) {
    return state.settings.eventCategories.find(c => c.id === catId) || state.settings.eventCategories[0];
  }

  function getTaskCategory(catId) {
    return state.settings.taskCategories.find(c => c.id === catId) || state.settings.taskCategories[0];
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let toastTimer = null;
  function showToast(msg, duration = 2200) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
  }

  function setLoading(show) {
    $('loadingOverlay').classList.toggle('hidden', !show);
  }

  /* ==================== Backend Bridge (GAS / PWA Fetch API / Local Fallback) ==================== */
  const API_URL_KEY = 'my_calendar_gas_api_url_v1';
  const API_SECRET_KEY = 'my_calendar_gas_api_secret_v1';

  function getApiConfig() {
    return {
      url: (localStorage.getItem(API_URL_KEY) || '').trim(),
      secret: (localStorage.getItem(API_SECRET_KEY) || '').trim()
    };
  }

  function saveApiConfig(url, secret) {
    localStorage.setItem(API_URL_KEY, (url || '').trim());
    localStorage.setItem(API_SECRET_KEY, (secret || '').trim());
  }

  function hasRemoteBackend() {
    return !!(IS_GAS || getApiConfig().url);
  }

  function callServer(fnName, args = []) {
    return new Promise((resolve, reject) => {
      if (IS_GAS) {
        google.script.run
          .withSuccessHandler(resolve)
          .withFailureHandler(reject)[fnName](...args);
        return;
      }

      const api = getApiConfig();
      if (api.url) {
        fetch(api.url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            token: api.secret,
            fn: fnName,
            args: args
          }),
          redirect: 'follow'
        })
          .then(res => {
            if (!res.ok) throw new Error('서버 응답 오류 (' + res.status + ')');
            return res.text();
          })
          .then(text => {
            let parsed;
            try {
              parsed = JSON.parse(text);
            } catch (e) {
              throw new Error('GAS 배포 설정을 "모든 사용자(Anyone)"로 확인해 주세요.');
            }
            if (!parsed || !parsed.ok) {
              throw new Error((parsed && parsed.error) || '서버 요청 실패');
            }
            resolve(parsed.data);
          })
          .catch(reject);
        return;
      }

      // 서버 미연동 시 로컬 미리보기용 Mock
      setTimeout(() => {
        try { resolve(localMockHandler(fnName, args)); } catch (err) { reject(err); }
      }, 80);
    });
  }

  function localMockHandler(fnName, args) {
    const STORAGE_KEY = 'my_calendar_local_v1';
    const raw = localStorage.getItem(STORAGE_KEY);
    let db = raw ? JSON.parse(raw) : {
      items: createDemoItems(),
      settings: state.settings,
      cycles: createDemoCycles(),
      yearlyPlans: createDemoYearlyPlans()
    };
    if (!db.cycles) db.cycles = createDemoCycles();
    if (!db.yearlyPlans) db.yearlyPlans = createDemoYearlyPlans();

    if (fnName === 'getInitialData') {
      return {
        items: db.items,
        settings: db.settings,
        cycles: db.cycles,
        yearlyPlans: db.yearlyPlans,
        telegram: state.telegram
      };
    }
    if (fnName === 'saveItem') {
      const itm = Object.assign({}, args[0]);
      if (!itm.id) itm.id = 'itm_' + Date.now();
      const idx = db.items.findIndex(x => x.id === itm.id);
      if (idx >= 0) db.items[idx] = itm; else db.items.push(itm);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return itm;
    }
    if (fnName === 'toggleTaskComplete') {
      const [id, completed, completedAt, occurrenceDate] = args;
      const found = db.items.find(x => x.id === id);
      if (found) {
        if (found.recurrence && occurrenceDate) {
          found.completedDates = found.completedDates || {};
          if (completed) found.completedDates[occurrenceDate] = completedAt || new Date().toISOString();
          else delete found.completedDates[occurrenceDate];
        } else {
          found.completed = completed;
          found.completedAt = completed ? completedAt : '';
        }
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return { ok: true };
    }
    if (fnName === 'excludeOccurrence') {
      const [id, occurrenceDate] = args;
      const found = db.items.find(x => x.id === id);
      if (found) {
        found.excludedDates = found.excludedDates || [];
        if (!found.excludedDates.includes(occurrenceDate)) found.excludedDates.push(occurrenceDate);
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return { ok: true };
    }
    if (fnName === 'moveItemTime') {
      const [id, date, startTime, endTime, notifyTime] = args;
      const found = db.items.find(x => x.id === id);
      if (found) {
        found.date = date;
        found.endDate = date;
        found.startTime = startTime;
        found.endTime = endTime;
        if (notifyTime !== undefined) {
          if (found.notifyTime !== notifyTime) {
            found.notified = false;
            found.notifiedDates = [];
          }
          found.notifyTime = notifyTime;
        }
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return { ok: true };
    }
    if (fnName === 'deleteItem') {
      db.items = db.items.filter(x => x.id !== args[0]);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return { ok: true };
    }
    if (fnName === 'saveSettings') {
      db.settings = args[0];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return db.settings;
    }
    if (fnName === 'saveCycleRecord') {
      const rec = Object.assign({}, args[0]);
      if (!rec.id) rec.id = 'cyc_' + Date.now();
      const idx = db.cycles.findIndex(x => x.id === rec.id);
      if (idx >= 0) db.cycles[idx] = rec; else db.cycles.push(rec);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return rec;
    }
    if (fnName === 'deleteCycleRecord') {
      db.cycles = db.cycles.filter(x => x.id !== args[0]);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return { ok: true };
    }
    if (fnName === 'saveYearlyPlan') {
      const pl = Object.assign({}, args[0]);
      if (!pl.id) pl.id = 'yp_' + Date.now();
      const idx = db.yearlyPlans.findIndex(x => x.id === pl.id);
      if (idx >= 0) db.yearlyPlans[idx] = pl; else db.yearlyPlans.push(pl);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return pl;
    }
    if (fnName === 'deleteYearlyPlan') {
      db.yearlyPlans = db.yearlyPlans.filter(x => x.id !== args[0]);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return { ok: true };
    }
    return { ok: true };
  }

  function createDemoCycles() {
    return [
      { id: 'cyc_1',  startDate: '2025-10-08', endDate: '2025-10-13', memo: '' },
      { id: 'cyc_2',  startDate: '2025-11-06', endDate: '2025-11-10', memo: '' },
      { id: 'cyc_3',  startDate: '2025-12-04', endDate: '2025-12-11', memo: '' },
      { id: 'cyc_4',  startDate: '2026-01-03', endDate: '2026-01-09', memo: '' },
      { id: 'cyc_5',  startDate: '2026-01-31', endDate: '2026-02-07', memo: '' },
      { id: 'cyc_6',  startDate: '2026-03-01', endDate: '2026-03-07', memo: '' },
      { id: 'cyc_7',  startDate: '2026-03-31', endDate: '2026-04-06', memo: '' },
      { id: 'cyc_8',  startDate: '2026-04-30', endDate: '2026-05-04', memo: '' },
      { id: 'cyc_9',  startDate: '2026-06-02', endDate: '2026-06-07', memo: '' },
      { id: 'cyc_10', startDate: '2026-07-01', endDate: '2026-07-05', memo: '' },
      { id: 'cyc_11', startDate: '2026-07-31', endDate: '2026-08-04', memo: '' },
      { id: 'cyc_12', startDate: '2026-08-31', endDate: '2026-09-05', memo: '' },
      { id: 'cyc_13', startDate: '2026-09-28', endDate: '2026-10-03', memo: '' },
      { id: 'cyc_14', startDate: '2026-10-29', endDate: '2026-11-04', memo: '' },
      { id: 'cyc_15', startDate: '2026-11-26', endDate: '',           memo: '최근 한두달 많이 부음' }
    ];
  }

  function createDemoYearlyPlans() {
    const y = new Date().getFullYear();
    return [
      { id: 'yp_1', title: '추석 연휴', startDate: y + '-09-24', endDate: y + '-09-26', color: '#E6E6E8', memo: '' },
      { id: 'yp_2', title: '마지막 근무일', startDate: y + '-12-24', endDate: y + '-12-24', color: '#EBF1E7', memo: '' },
      { id: 'yp_3', title: '크리스마스', startDate: y + '-12-25', endDate: y + '-12-25', color: '#F8E5E5', memo: '' }
    ];
  }

  function createDemoItems() {
    const today = toDateStr(new Date());
    return [
      { id: 'd1', type: 'event', title: '영상 업로드', memo: '', date: today, endDate: today, startTime: '', endTime: '', isAllDay: true, categoryId: 'ev3', completed: false },
      { id: 'd2', type: 'task', title: '🛏️ 수면 | 12:50 - 06:50', memo: '', date: today, endDate: today, startTime: '07:00', endTime: '', isAllDay: false, categoryId: 'tk1', completed: true, completedAt: new Date().toISOString() },
      { id: 'd3', type: 'task', title: '위클리 플랜', memo: '', date: today, endDate: today, startTime: '08:00', endTime: '', isAllDay: false, categoryId: 'tk1', completed: true, completedAt: new Date().toISOString() },
      { id: 'd4', type: 'task', title: '손톱 정리', memo: '', date: today, endDate: today, startTime: '08:00', endTime: '', isAllDay: false, categoryId: 'tk3', completed: false },
      { id: 'd5', type: 'event', title: '근무', memo: '오전 회의 및 자료 정리', date: today, endDate: today, startTime: '09:00', endTime: '17:00', isAllDay: false, categoryId: 'ev1', completed: false },
      { id: 'd6', type: 'task', title: '미니약과', memo: '', date: today, endDate: today, startTime: '09:15', endTime: '', isAllDay: false, categoryId: 'tk4', completed: true, completedAt: new Date().toISOString() },
      { id: 'd7', type: 'task', title: '재고조사', memo: '', date: today, endDate: today, startTime: '15:00', endTime: '', isAllDay: false, categoryId: 'tk2', completed: false },
      { id: 'd8', type: 'task', title: '부엌 정리정돈', memo: '', date: today, endDate: today, startTime: '19:00', endTime: '', isAllDay: false, categoryId: 'tk3', completed: false },
      { id: 'd9', type: 'task', title: '세탁', memo: '', date: today, endDate: today, startTime: '19:00', endTime: '', isAllDay: false, categoryId: 'tk3', completed: true, completedAt: new Date().toISOString() }
    ];
  }

  /* ==================== Recurrence Engine & Filtering ==================== */
  function isItemVisible(item) {
    return !state.hiddenCategories.has(item.categoryId);
  }

  function matchesRecurrenceOnDate(item, targetDateStr) {
    const rec = item.recurrence;
    if (!rec || !item.date || targetDateStr < item.date) return false;
    if (item.excludedDates && item.excludedDates.includes(targetDateStr)) return false;
    if (rec.endType === 'on' && rec.endDate && targetDateStr > rec.endDate) return false;

    const sp = item.date.split('-').map(Number);
    const tp = targetDateStr.split('-').map(Number);
    const sDate = new Date(sp[0], sp[1] - 1, sp[2]);
    const tDate = new Date(tp[0], tp[1] - 1, tp[2]);
    const interval = Math.max(1, parseInt(rec.interval, 10) || 1);
    let occIndex = 0;

    if (rec.freq === 'daily') {
      const diffDays = Math.round((tDate - sDate) / 86400000);
      if (diffDays % interval !== 0) return false;
      occIndex = Math.floor(diffDays / interval) + 1;
    } else if (rec.freq === 'weekly') {
      const wdays = (rec.weekdays && rec.weekdays.length) ? rec.weekdays : [sDate.getDay()];
      if (!wdays.includes(tDate.getDay())) return false;
      const sMon = getMondayOf(sDate);
      const tMon = getMondayOf(tDate);
      const diffWeeks = Math.round((tMon - sMon) / (7 * 86400000));
      if (diffWeeks < 0 || diffWeeks % interval !== 0) return false;

      if (rec.endType === 'after') {
        let cnt = 0;
        const maxCount = Math.max(1, parseInt(rec.count, 10) || 1);
        for (let w = 0; w <= diffWeeks; w += interval) {
          const wMon = new Date(sMon.getFullYear(), sMon.getMonth(), sMon.getDate() + w * 7);
          for (let d = 0; d < 7; d++) {
            const cur = new Date(wMon.getFullYear(), wMon.getMonth(), wMon.getDate() + d);
            if (cur < sDate || cur > tDate) continue;
            if (wdays.includes(cur.getDay())) cnt++;
          }
          if (cnt > maxCount) return false;
        }
        occIndex = cnt;
      }
    } else if (rec.freq === 'monthly') {
      const diffMonths = (tp[0] - sp[0]) * 12 + (tp[1] - sp[1]);
      if (diffMonths < 0 || diffMonths % interval !== 0) return false;
      const lastDayOfTarget = new Date(tp[0], tp[1], 0).getDate();
      if (tp[2] !== Math.min(sp[2], lastDayOfTarget)) return false;
      occIndex = Math.floor(diffMonths / interval) + 1;
    } else if (rec.freq === 'yearly') {
      const diffYears = tp[0] - sp[0];
      if (diffYears < 0 || diffYears % interval !== 0) return false;
      if (tp[1] !== sp[1]) return false;
      const lastDayOfTarget = new Date(tp[0], tp[1], 0).getDate();
      if (tp[2] !== Math.min(sp[2], lastDayOfTarget)) return false;
      occIndex = Math.floor(diffYears / interval) + 1;
    } else {
      return false;
    }

    if (rec.endType === 'after' && occIndex > (parseInt(rec.count, 10) || 1)) return false;
    return true;
  }

  function formatRecurrenceSummary(rec) {
    if (!rec) return '반복 안 함';
    const interval = Math.max(1, parseInt(rec.interval, 10) || 1);
    const freqMap = { daily: '일', weekly: '주', monthly: '개월', yearly: '년' };
    let text = interval === 1
      ? ({ daily: '매일', weekly: '매주', monthly: '매월', yearly: '매년' }[rec.freq] || '')
      : (interval + (freqMap[rec.freq] || '') + '마다');

    if (rec.freq === 'weekly' && rec.weekdays && rec.weekdays.length) {
      const order = [1, 2, 3, 4, 5, 6, 0];
      const names = order.filter(d => rec.weekdays.includes(d)).map(d => WEEKDAYS_SHORT[d]);
      text += ' ' + names.join('·');
    }
    if (rec.endType === 'on' && rec.endDate) {
      text += ' (' + rec.endDate + '까지)';
    } else if (rec.endType === 'after' && rec.count) {
      text += ' (' + rec.count + '회)';
    }
    return text;
  }

  function getItemsForDate(dateStr) {
    const result = [];
    for (let i = 0; i < state.items.length; i++) {
      const item = state.items[i];
      if (!isItemVisible(item)) continue;

      if (item.recurrence) {
        if (matchesRecurrenceOnDate(item, dateStr)) {
          const compAt = (item.completedDates && item.completedDates[dateStr]) || '';
          result.push(Object.assign({}, item, {
            _occurrenceDate: dateStr,
            _isRecurring: true,
            _master: item,
            completed: item.type === 'task' ? !!compAt : false,
            completedAt: compAt
          }));
        }
      } else {
        const start = item.date;
        const end = item.endDate || item.date;
        if (dateStr >= start && dateStr <= end) {
          result.push(item);
        }
      }
    }
    return result;
  }

  /* ==================== Header & View Switching ==================== */
  const timelineViews = { daily: 1, three: 3 };
  function timelineDays() {
    return timelineViews[state.view] || 0;
  }

  function switchView(nextView) {
    state.view = nextView;
    if (nextView === 'yearly') state.yearlyYear = new Date().getFullYear();
    if (nextView === 'monthly') {
      const now = new Date();
      state.monthlyYear = now.getFullYear();
      state.monthlyMonth = now.getMonth();
      monthlyScrollState.focusToday = true;
    }
    renderAll();
    if (timelineDays()) scrollTimelineToStart();
    if (nextView === 'yearly') {
      $('yearlyGrid').querySelector('.y-month-card.is-current')?.scrollIntoView({
        block: 'center', behavior: 'instant'
      });
    }
  }

  function openDailyView(date) {
    state.selectedDate = date;
    switchView('daily');
  }

  function renderHeader() {
    const today = new Date();
    $('todayNum').textContent = today.getDate();

    document.querySelectorAll('.view-tab').forEach(tab => {
      tab.classList.toggle('active', tab.dataset.view === state.view);
    });

    $('dailyView').classList.toggle('hidden', !timelineDays());
    $('monthlyView').classList.toggle('hidden', state.view !== 'monthly');
    $('yearlyView').classList.toggle('hidden', state.view !== 'yearly');
    $('cycleView').classList.toggle('hidden', state.view !== 'cycle');
    $('monthlyDensityGroup').classList.toggle('hidden', state.view !== 'monthly');
    $('btnToggleView').classList.add('hidden'); // 탭 바로 대체

    if (timelineDays()) {
      const d = parseDateStr(state.selectedDate);
      $('headerMonth').textContent = (d.getMonth() + 1) + '월';
      $('headerYear').textContent = d.getFullYear();
    } else if (state.view === 'monthly') {
      $('headerMonth').textContent = (state.monthlyMonth + 1) + '월';
      $('headerYear').textContent = state.monthlyYear;
      document.querySelectorAll('.density-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === state.monthlyMode);
      });
    } else if (state.view === 'yearly') {
      $('headerMonth').textContent = '연간 일정표';
      $('headerYear').textContent = state.yearlyYear;
    } else if (state.view === 'cycle') {
      $('headerMonth').textContent = 'Cycle';
      $('headerYear').textContent = '';
    }
  }

  function renderAll() {
    saveLocalCache();
    renderHeader();
    renderDrawerFilters();
    if (timelineDays()) {
      renderDailyView();
    } else if (state.view === 'monthly') {
      renderMonthlyView();
    } else if (state.view === 'yearly') {
      renderYearlyView();
    } else if (state.view === 'cycle') {
      renderCycleView();
    }
  }

  /* ==================== DAILY VIEW RENDERING ==================== */
  function renderDailyView() {
    const d = parseDateStr(state.selectedDate);
    $('dailyDayNum').textContent = pad2(d.getDate());
    const wdEl = $('dailyWeekday');
    wdEl.textContent = WEEKDAYS_FULL[d.getDay()];
    wdEl.className = 'daily-weekday' + (d.getDay() === 6 ? ' sat' : d.getDay() === 0 ? ' sun' : '');

    const count = timelineDays();
    if (!count) return;
    const multi = count > 1;
    const view = $('dailyView');
    view.classList.toggle('multi-day', multi);
    view.style.setProperty('--days', count);
    const headings = $('dayHeadings');
    headings.replaceChildren();
    headings.classList.toggle('hidden', !multi);
    $('dailyDateTitle').classList.toggle('hidden', multi);
    $('btnPrevDay').setAttribute('aria-label', count + '일 전');
    $('btnNextDay').setAttribute('aria-label', count + '일 후');
    const grid = $('timelineGrid');
    const allDays = $('dailyAllDayWrap');
    grid.replaceChildren();
    allDays.replaceChildren();
    const startHour = state.showEarlyHours ? 0 : 6;
    grid.style.height = ((24 - startHour) * HOUR_HEIGHT) + 'px';

    for (let index = 0; index < count; index++) {
      const date = addDays(state.selectedDate, index);
      const items = getItemsForDate(date);
      let wrap = allDays;
      if (multi) {
        const day = parseDateStr(date);
        const weekday = day.getDay();
        const button = document.createElement('button');
        button.className = 'day-heading' + (weekday === 0 ? ' sun' : weekday === 6 ? ' sat' : '');
        if (date === toDateStr(new Date())) button.setAttribute('aria-current', 'date');
        button.title = date + ' 일간 보기';
        button.setAttribute('aria-label', button.title);
        const number = document.createElement('strong');
        number.textContent = (day.getDate() === 1 ? (day.getMonth() + 1) + '/' : '') + day.getDate();
        button.append(WEEKDAYS_SHORT[weekday], number);
        button.addEventListener('click', () => openDailyView(date));
        headings.appendChild(button);
        wrap = document.createElement('div');
        wrap.className = 'day-all';
        allDays.appendChild(wrap);
      }
      renderAllDayItems(items, wrap);
      const column = document.createElement('div');
      column.className = 'day-column';
      column.dataset.date = date;
      grid.appendChild(column);
      renderTimeColumn(items, column, date, index, startHour);
    }
    syncTimelineWidth();
  }

  function syncTimelineWidth() {
    const scroller = $('timelineScroll');
    $('dailyView').style.setProperty('--scrollbar', (scroller.offsetWidth - scroller.clientWidth) + 'px');
  }

  function renderAllDayItems(dayItems, allDayWrap) {

    // 1) All-day 영역 (종일 일정 최상단 + 시간 미지정 할일)
    const allDayEvents = dayItems.filter(i => i.type === 'event' && (i.isAllDay || !i.startTime));
    const allDayTasks = dayItems.filter(i => i.type === 'task' && (i.isAllDay || !i.startTime));


    allDayEvents.forEach(ev => {
      const cat = getEventCategory(ev.categoryId);
      const bg = cat.allDayColor || cat.color;
      const bar = document.createElement('div');
      bar.className = 'allday-event-bar';
      bar.style.background = bg;
      bar.style.color = getContrastTextColor(bg);
      bar.style.border = '1px solid ' + cat.color;

      const titleSpan = document.createElement('span');
      titleSpan.className = 'allday-event-title';
      titleSpan.textContent = ev.title + (ev.recurrence ? ' ↻' : '');
      bar.appendChild(titleSpan);

      if (ev.memo) {
        const memoIcon = document.createElement('span');
        memoIcon.className = 'tl-event-memo-icon';
        memoIcon.style.color = 'currentColor';
        memoIcon.title = ev.memo;
        memoIcon.innerHTML = '<svg width="10.5" height="10.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line></svg>';
        bar.appendChild(memoIcon);
      }

      bar.addEventListener('click', () => openItemModal(ev));
      allDayWrap.appendChild(bar);
    });

    allDayTasks.forEach(tk => {
      const row = document.createElement('div');
      row.className = 'allday-task-row' + (tk.completed ? ' completed' : '');

      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = 'concentric-btn' + (tk.completed ? ' checked' : '');
      checkBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleToggleTask(tk);
      });

      const titleSpan = document.createElement('span');
      titleSpan.className = 'tl-task-title';
      titleSpan.textContent = tk.title;

      row.appendChild(checkBtn);
      row.appendChild(titleSpan);
      if (tk.memo) {
        const memoInline = document.createElement('span');
        memoInline.className = 'tl-task-memo-inline';
        memoInline.textContent = '· ' + tk.memo;
        row.appendChild(memoInline);

        const memoIcon = document.createElement('span');
        memoIcon.className = 'tl-task-memo-icon';
        memoIcon.title = tk.memo;
        memoIcon.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line></svg>';
        row.appendChild(memoIcon);
      }
      row.addEventListener('click', () => openItemModal(tk));
      allDayWrap.appendChild(row);
    });

  }

  function renderTimeColumn(dayItems, grid, date, index, startHour) {
    const startMins = startHour * 60;
    for (let h = startHour; h < 24; h++) {
      const row = document.createElement('div');
      row.className = 'hour-row';
      row.style.top = ((h - startHour) * HOUR_HEIGHT) + 'px';

      const label = document.createElement('div');
      label.className = 'hour-label';
      const h12 = h === 0 ? '12시' : (h <= 12 ? h + '시' : (h - 12) + '시');
      label.textContent = h12;

      const line = document.createElement('div');
      line.className = 'hour-line';
      line.addEventListener('click', () => {
        openNewItemModal({
          date,
          startTime: pad2(h) + ':00',
          endTime: h === 23 ? '23:59' : pad2(h + 1) + ':00',
          isAllDay: false
        });
      });

      if (index === 0) row.appendChild(label);
      row.appendChild(line);
      grid.appendChild(row);
    }

    // 3) Timed Items Layer + Overlap Layout (최대 4열)
    const layer = document.createElement('div');
    layer.className = 'timeline-items-layer';
    grid.appendChild(layer);

    // 현재 시각 표시선 (오늘일 때만)
    updateNowLine(layer);

    const timedItems = dayItems.filter(i => {
      if (i.isAllDay || !i.startTime) return false;
      const sm = timeToMins(i.startTime);
      if (sm === null) return false;
      if (!state.showEarlyHours) {
        const em = i.type === 'event' ? (timeToMins(i.endTime) || sm + 60) : (sm + 25);
        if (em <= startMins) return false;
      }
      return true;
    });
    const laidOut = computeOverlapLayout(timedItems);

    laidOut.forEach(entry => {
      const item = entry.item;
      const clampedStart = Math.max(startMins, entry.startMin);
      const topPx = ((clampedStart - startMins) / 60) * HOUR_HEIGHT;
      const heightPx = Math.max(24, ((entry.endMin - clampedStart) / 60) * HOUR_HEIGHT);
      const colSpan = entry.colSpan || 1;
      const widthPct = (colSpan * 100) / entry.totalCols;
      const leftPct = (entry.col * 100) / entry.totalCols;
      const isNarrow = (entry.totalCols / colSpan) >= 3;

      if (item.type === 'event') {
        const cat = getEventCategory(item.categoryId);
        const card = document.createElement('div');
        card.className = 'tl-event' + (isNarrow ? ' tl-item-narrow' : '');
        card.style.top = topPx + 'px';
        card.style.height = (heightPx - 2) + 'px';
        card.style.left = 'calc(' + leftPct + '% + 2px)';
        card.style.width = 'calc(' + widthPct + '% - 4px)';
        card.style.setProperty('--ev-color', cat.color);
        card.style.setProperty('--ev-bg', cat.allDayColor || hexToRgba(cat.color, 0.25));

        const topWrap = document.createElement('div');
        topWrap.className = 'tl-event-top';

        const titleRow = document.createElement('div');
        titleRow.className = 'tl-event-title-row';

        const titleEl = document.createElement('div');
        titleEl.className = 'tl-event-title';
        titleEl.textContent = item.title + (item.recurrence ? ' ↻' : '');
        titleRow.appendChild(titleEl);

        if (item.memo && heightPx < 52) {
          const memoIcon = document.createElement('span');
          memoIcon.className = 'tl-event-memo-icon';
          memoIcon.title = item.memo;
          memoIcon.innerHTML = '<svg width="10.5" height="10.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line></svg>';
          titleRow.appendChild(memoIcon);
        }

        topWrap.appendChild(titleRow);

        if (item.memo && heightPx >= 52) {
          const memoEl = document.createElement('div');
          memoEl.className = 'tl-event-memo';
          memoEl.textContent = item.memo;
          topWrap.appendChild(memoEl);
        }

        card.appendChild(topWrap);

        if (heightPx >= 32) {
          const timeEl = document.createElement('div');
          timeEl.className = 'tl-event-time';
          timeEl.textContent = formatTimeRangeWithDuration(item.startTime, item.endTime);
          timeEl.dataset.short = [item.startTime, item.endTime].filter(Boolean).join('–');
          card.appendChild(timeEl);
        }

        // 상단/하단 리사이즈 핸들 (시간 늘리기/줄이기)
        // 터치가 기본 입력인 PC에서도 실제 마우스가 들어오면 핸들을 표시한다.
        const updateMouseHover = e => {
          card.classList.toggle('has-mouse', e.pointerType === 'mouse');
        };
        card.addEventListener('pointerenter', updateMouseHover);
        card.addEventListener('pointerdown', updateMouseHover);
        card.addEventListener('pointerleave', e => {
          if (e.pointerType === 'mouse') card.classList.remove('has-mouse');
        });

        const topHandle = document.createElement('div');
        topHandle.className = 'ev-resize-handle top';
        topHandle.title = '드래그하여 시작 시간 조절';
        attachResizeHandle(topHandle, card, item, 'top');
        card.appendChild(topHandle);

        const bottomHandle = document.createElement('div');
        bottomHandle.className = 'ev-resize-handle bottom';
        bottomHandle.title = '드래그하여 종료 시간 조절';
        attachResizeHandle(bottomHandle, card, item, 'bottom');
        card.appendChild(bottomHandle);

        attachDragAndClick(card, item);
        layer.appendChild(card);
      } else {
        // Timed Task (컴팩트 높이 20px)
        const row = document.createElement('div');
        row.className = 'tl-task' + (item.completed ? ' completed' : '') + (isNarrow ? ' tl-item-narrow' : '');
        row.style.top = (topPx - 1) + 'px';
        row.style.height = '20px';
        row.style.left = 'calc(' + leftPct + '% + 2px)';
        row.style.width = 'calc(' + widthPct + '% - 4px)';

        const checkBtn = document.createElement('button');
        checkBtn.type = 'button';
        checkBtn.className = 'concentric-btn' + (item.completed ? ' checked' : '');
        checkBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        checkBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          handleToggleTask(item);
        });

        const titleEl = document.createElement('span');
        titleEl.className = 'tl-task-title';
        titleEl.textContent = item.title + (item.recurrence ? ' ↻' : '');

        row.appendChild(checkBtn);
        row.appendChild(titleEl);

        if (item.memo) {
          const memoInline = document.createElement('span');
          memoInline.className = 'tl-task-memo-inline';
          memoInline.textContent = '· ' + item.memo;
          row.appendChild(memoInline);

          const memoIcon = document.createElement('span');
          memoIcon.className = 'tl-task-memo-icon';
          memoIcon.title = item.memo;
          memoIcon.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line></svg>';
          row.appendChild(memoIcon);
        }

        attachDragAndClick(row, item);
        layer.appendChild(row);
      }
    });
  }

  /**
   * Across 스타일 동적 다중 열 배치 알고리즘 (1열 ~ 최대 4열)
   * - 겹치지 않으면 1열(전체 폭)
   * - 겹치는 시간대의 일정/할일 클러스터는 최대 4열까지 자동 분할
   * - 긴 일정(예: 근무)이 좌측 열, 짧은 할일들이 우측 열에 자연스럽게 쌓이도록 정렬
   */
  function computeOverlapLayout(items) {
    const entries = items.map(item => {
      const s = timeToMins(item.startTime);
      let e;
      if (item.type === 'event') {
        const rawE = timeToMins(item.endTime);
        e = (rawE !== null && rawE > s) ? rawE : s + 60;
        if (e - s < 30) e = s + 30;
      } else {
        // 할일은 컴팩트 높이에 맞춰 약 25분으로 겹침 판정
        e = s + 25;
      }
      return { item, startMin: s, endMin: e, col: 0, totalCols: 1 };
    }).filter(x => x.startMin !== null);

    // 시작 시각 오름차순, 같으면 긴 일정이 먼저(좌측 열) 오도록 정렬
    entries.sort((a, b) => {
      if (a.startMin !== b.startMin) return a.startMin - b.startMin;
      return (b.endMin - b.startMin) - (a.endMin - a.startMin);
    });

    // Connected components (겹치는 그룹) 분할
    const clusters = [];
    let currentCluster = [];
    let clusterEnd = -1;

    entries.forEach(entry => {
      if (currentCluster.length === 0 || entry.startMin < clusterEnd) {
        currentCluster.push(entry);
        clusterEnd = Math.max(clusterEnd, entry.endMin);
      } else {
        clusters.push(currentCluster);
        currentCluster = [entry];
        clusterEnd = entry.endMin;
      }
    });
    if (currentCluster.length > 0) clusters.push(currentCluster);

    // 각 클러스터 내 열 배정 (최대 4열)
    clusters.forEach(cluster => {
      const colEnds = []; // 각 열의 마지막 endMin
      cluster.forEach(entry => {
        let placed = false;
        for (let c = 0; c < colEnds.length; c++) {
          if (colEnds[c] <= entry.startMin) {
            entry.col = c;
            colEnds[c] = entry.endMin;
            placed = true;
            break;
          }
        }
        if (!placed) {
          if (colEnds.length < 4) {
            entry.col = colEnds.length;
            colEnds.push(entry.endMin);
          } else {
            // 4열 초과 시 가장 빨리 끝나는 열에 배치
            let minCol = 0;
            for (let c = 1; c < 4; c++) {
              if (colEnds[c] < colEnds[minCol]) minCol = c;
            }
            entry.col = minCol;
            colEnds[minCol] = Math.max(colEnds[minCol], entry.endMin);
          }
        }
      });

      const totalCols = Math.min(4, Math.max(1, colEnds.length));
      cluster.forEach(entry => {
        entry.totalCols = totalCols;
        // 오른쪽 인접 열이 해당 시간대에 비어있으면 자동으로 확장 (Across/구글캘린더 방식)
        let span = 1;
        for (let nextCol = entry.col + 1; nextCol < totalCols; nextCol++) {
          const blocked = cluster.some(other =>
            other !== entry &&
            other.col === nextCol &&
            other.startMin < entry.endMin &&
            other.endMin > entry.startMin
          );
          if (blocked) break;
          span++;
        }
        entry.colSpan = span;
      });
    });

    return entries;
  }

  /* ==================== EVENT RESIZE & 2-STAGE TOUCH MODE ==================== */
  let activeResizeCard = null;
  let resizeModeBadge = null;

  function clearResizeMode() {
    if (activeResizeCard) {
      activeResizeCard.classList.remove('is-resize-mode');
      activeResizeCard = null;
    }
    if (resizeModeBadge) {
      resizeModeBadge.remove();
      resizeModeBadge = null;
    }
  }

  function enterResizeMode(cardEl) {
    clearResizeMode();
    activeResizeCard = cardEl;
    cardEl.classList.add('is-resize-mode');
    if (navigator.vibrate) navigator.vibrate([25, 45, 25]);
    resizeModeBadge = document.createElement('div');
    resizeModeBadge.className = 'drag-time-badge';
    resizeModeBadge.textContent = '⇕ 위·아래 핸들을 드래그해 크기 조절';
    document.body.appendChild(resizeModeBadge);
  }

  document.addEventListener('pointerdown', (e) => {
    if (activeResizeCard && !activeResizeCard.contains(e.target)) {
      clearResizeMode();
    }
  }, true);

  // 화면에는 서버가 확인한 목록 위에 대기 중인 변경을 순서대로 적용한다.
  let confirmedItems = null;
  const writes = [];
  let tempSequence = 0;
  let loadVersion = 0;
  let refreshPending = false;
  let loadingData = false;

  function saveChange(item) {
    return { fn: 'saveItem', id: item.id || 'pending_' + (++tempSequence), item, create: !item.id };
  }

  function applyChange(items, change, saved) {
    const { fn, id, args } = change;
    if (fn === 'deleteItem') return items.filter(x => x.id !== id);
    const index = items.findIndex(x => x.id === id);
    const next = items.slice();
    if (fn === 'saveItem') {
      const value = saved || { ...change.item, id };
      if (index < 0) next.push(value);
      else next[index] = value;
      return next;
    }
    if (index < 0) return items;
    const item = { ...items[index] };
    if (fn === 'excludeOccurrence') {
      item.excludedDates = [...new Set([...(item.excludedDates || []), args[0]])];
    } else if (fn === 'moveItemTime') {
      const [date, startTime, endTime, notifyTime] = args;
      Object.assign(item, { date, startTime, endTime, notifyTime, notified: false, notifiedDates: [] });
    } else if (fn === 'toggleTaskComplete') {
      const [completed, completedAt, date] = args;
      if (date) {
        item.completedDates = { ...item.completedDates };
        if (completed) item.completedDates[date] = completedAt;
        else delete item.completedDates[date];
      } else Object.assign(item, { completed, completedAt });
    }
    next[index] = item;
    return next;
  }

  function renderPending() {
    state.items = writes.reduce((items, change) => applyChange(items, change), confirmedItems);
    renderAll();
  }

  function submitChanges(message, ...changes) {
    if (!writes.length) {
      confirmedItems = state.items;
      if (loadingData) refreshPending = true;
      loadVersion++;
      loadingData = false;
      setLoading(false);
    }
    const first = writes.length === 0;
    const batch = { message };
    for (const change of changes) change.batch = batch;
    writes.push(...changes);
    renderPending();
    showToast('저장 중...', 60000);
    if (first) flushChanges();
  }

  async function flushChanges() {
    let failure = '';
    let message;
    while (writes.length) {
      const change = writes[0];
      const { fn, id, create, item, args } = change;
      message = change.batch.message;
      try {
        const params = item ? [{ ...item, id: create ? '' : id }] : [id, ...(args || [])];
        const saved = await callServer(fn, params);
        if (saved?.ok === false) throw new Error(saved.error || '서버 요청 실패');
        if (fn === 'saveItem' && (!saved?.id || (!create && saved.id !== id))) {
          throw new Error('저장된 일정 ID를 확인할 수 없습니다.');
        }
        confirmedItems = applyChange(confirmedItems, change, saved);
        if (create) {
          // 생성 응답 전에 다시 편집하거나 이동한 경우에도 서버 ID로 전송한다.
          const visible = state.items.find(x => x.id === id);
          if (visible) visible.id = saved.id;
          for (const pending of writes) if (pending.id === id) pending.id = saved.id;
          if (state.editingItem?.id === id) state.editingItem.id = saved.id;
        }
        writes.shift();
      } catch (err) {
        failure = '저장 실패: ' + err.message;
        // 반복 일정 분리 시 새 항목 생성에 실패하면 원본은 유지한다.
        const cancelled = new Set([change.batch]);
        if (create) {
          for (const pending of writes) if (pending.id === id) cancelled.add(pending.batch);
          if (state.editingItem?.id === id) state.editingItem.id = '';
        }
        for (let i = writes.length - 1; i >= 0; i--) {
          if (cancelled.has(writes[i].batch)) writes.splice(i, 1);
        }
        refreshPending = true;
      }
      renderPending();
    }
    confirmedItems = null;
    showToast(failure || message, failure ? 5500 : 2200);
    if (refreshPending) {
      refreshPending = false;
      loadData(false, true);
    }
  }

  window.addEventListener('beforeunload', event => {
    if (!writes.length) return;
    event.preventDefault();
    event.returnValue = '';
  });

  async function applyTimeChangeFromTimeline(item, newStartStr, newEndStr, actionType, dayDelta = 0) {
    const master = item._master || item;
    const isEvent = master.type === 'event';
    const finalEndStr = isEvent ? newEndStr : '';
    const newNotifyTime = shiftTimeMins(newStartStr, -10);
    const toastBase = actionType === 'resize'
      ? '시간 변경됨: ' + formatTimeRangeWithDuration(newStartStr, finalEndStr)
      : '시간 이동됨: ' + formatKoreanTime(newStartStr);

    if (master.recurrence) {
      const occDate = item._occurrenceDate || state.selectedDate;
      const origMasterDate = master.date;
      const scope = await askRecurrenceScope('edit', occDate, dayDelta ? addDays(occDate, dayDelta) : '');
      if (!scope) {
        renderDailyView();
        return;
      }

      if (scope === 'this') {
        const singlePayload = Object.assign({}, master, {
          id: '',
          date: addDays(occDate, dayDelta),
          endDate: addDays(occDate, dayDelta),
          startTime: newStartStr,
          endTime: finalEndStr,
          notifyTime: newNotifyTime,
          notified: false,
          recurrence: null,
          completed: master.type === 'task' ? !!item.completed : false,
          completedAt: (master.type === 'task' && item.completed) ? (item.completedAt || new Date().toISOString()) : '',
          completedDates: {},
          excludedDates: [],
          notifiedDates: []
        });

        submitChanges('이 항목만 별개로 수정되었습니다.', saveChange(singlePayload),
          { fn: 'excludeOccurrence', id: master.id, args: [occDate] });
        return;
      }

      if (scope === 'following' && occDate > origMasterDate) {
        const prevDay = addDays(occDate, -1);
        const updatedOldMaster = Object.assign({}, master, {
          recurrence: Object.assign({}, master.recurrence, {
            endType: 'on',
            endDate: prevDay,
            count: 0
          })
        });

        const newCompDates = {};
        Object.keys(master.completedDates || {}).forEach(k => {
          if (k >= occDate) newCompDates[k] = master.completedDates[k];
        });
        const newExclDates = (master.excludedDates || []).filter(k => k >= occDate);
        const newSeriesPayload = Object.assign({}, master, {
          id: '',
          date: occDate,
          endDate: occDate,
          startTime: newStartStr,
          endTime: finalEndStr,
          notifyTime: newNotifyTime,
          notified: false,
          recurrence: JSON.parse(JSON.stringify(master.recurrence)),
          completedDates: newCompDates,
          excludedDates: newExclDates,
          notifiedDates: []
        });

        submitChanges('이후 모든 항목에 일괄 적용되었습니다.',
          saveChange(newSeriesPayload), saveChange(updatedOldMaster));
        return;
      }
    }

    if (dayDelta || (master.endDate && master.endDate !== master.date && !master.recurrence)) {
      const date = addDays(master.date, dayDelta);
      submitChanges(date + ' · ' + formatKoreanTime(newStartStr), saveChange({
        ...master, date, endDate: addDays(master.endDate || master.date, dayDelta),
        startTime: newStartStr, endTime: finalEndStr, notifyTime: newNotifyTime,
        notified: false, notifiedDates: []
      }));
      return;
    }
    submitChanges(toastBase + (master.recurrence ? ' (전체 적용)' : ''), {
      fn: 'moveItemTime', id: master.id, args: [master.date, newStartStr, finalEndStr, newNotifyTime]
    });
  }

  function attachResizeHandle(handleEl, cardEl, item, edge) {
    let startY = 0;
    let origStartMin = 0;
    let origEndMin = 0;
    let curStartMin = 0;
    let curEndMin = 0;
    let isResizing = false;
    let dragBadge = null;
    let activeTouch = false;
    let activeMouse = false;

    function getStartMins() {
      return (state.showEarlyHours ? 0 : 6) * 60;
    }

    function beginResize() {
      isResizing = true;
      if (activeMouse) {
        document.body.classList.add('resizing-event');
        handleEl.classList.add('is-resizing');
      }
      state.isInteractingWithItem = true;
      cardEl.classList.add('is-dragging');
      $('timelineScroll').style.overflowY = 'hidden';
      if (resizeModeBadge) {
        resizeModeBadge.remove();
        resizeModeBadge = null;
      }
      if (navigator.vibrate) navigator.vibrate(20);

      dragBadge = document.createElement('div');
      dragBadge.className = 'drag-time-badge';
      dragBadge.textContent = formatTimeRangeWithDuration(minsToTime(origStartMin), minsToTime(origEndMin));
      document.body.appendChild(dragBadge);
    }

    function updateVisual(sMin, eMin) {
      const baseMins = getStartMins();
      const topPx = ((Math.max(baseMins, sMin) - baseMins) / 60) * HOUR_HEIGHT;
      const heightPx = Math.max(24, ((eMin - Math.max(baseMins, sMin)) / 60) * HOUR_HEIGHT - 2);
      cardEl.style.top = topPx + 'px';
      cardEl.style.height = heightPx + 'px';

      const sStr = minsToTime(sMin);
      const eStr = minsToTime(eMin);
      const label = formatTimeRangeWithDuration(sStr, eStr);

      const timeEl = cardEl.querySelector('.tl-event-time');
      if (timeEl) {
        timeEl.textContent = label;
        timeEl.dataset.short = sStr + '–' + eStr;
      }
      if (dragBadge) dragBadge.textContent = label;
    }

    function cleanup() {
      isResizing = false;
      activeTouch = false;
      activeMouse = false;
      document.body.classList.remove('resizing-event');
      handleEl.classList.remove('is-resizing');
      state.isInteractingWithItem = false;
      $('timelineScroll').style.overflowY = '';
      cardEl.classList.remove('is-dragging');
      if (dragBadge) {
        dragBadge.remove();
        dragBadge = null;
      }
    }

    function commitResize() {
      clearResizeMode();
      if (curStartMin !== origStartMin || curEndMin !== origEndMin) {
        const newStartStr = minsToTime(curStartMin);
        const newEndStr = minsToTime(curEndMin);
        applyTimeChangeFromTimeline(item, newStartStr, newEndStr, 'resize');
      } else {
        renderDailyView();
      }
    }

    function applyDeltaY(dy) {
      const deltaMins = (dy / HOUR_HEIGHT) * 60;
      const minBound = getStartMins();
      if (edge === 'top') {
        const snapped = Math.round((origStartMin + deltaMins) / 15) * 15;
        curStartMin = Math.max(minBound, Math.min(origEndMin - 15, snapped));
      } else {
        const snapped = Math.round((origEndMin + deltaMins) / 15) * 15;
        curEndMin = Math.max(origStartMin + 15, Math.min(23 * 60 + 55, snapped));
      }
      updateVisual(curStartMin, curEndMin);
    }

    handleEl.addEventListener('contextmenu', (e) => e.preventDefault());

    // --- 모바일 터치 전용 (2단계 크기 조절 모드에서만 핸들이 활성화되므로 즉시 드래그) ---
    handleEl.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      if (!cardEl.classList.contains('is-resize-mode')) return;
      e.stopPropagation();
      e.preventDefault();
      activeTouch = true;
      startY = e.touches[0].clientY;
      origStartMin = timeToMins(item.startTime) ?? 0;
      const rawEnd = timeToMins(item.endTime);
      origEndMin = (rawEnd !== null && rawEnd > origStartMin) ? rawEnd : Math.min(23 * 60 + 59, origStartMin + 60);
      curStartMin = origStartMin;
      curEndMin = origEndMin;
      beginResize();
    }, { passive: false });

    handleEl.addEventListener('touchmove', (e) => {
      if (!activeTouch || !isResizing) return;
      e.stopPropagation();
      e.preventDefault();
      const dy = e.touches[0].clientY - startY;
      applyDeltaY(dy);
    }, { passive: false });

    handleEl.addEventListener('touchend', (e) => {
      if (!activeTouch && !isResizing) return;
      e.stopPropagation();
      e.preventDefault();
      const wasResizing = isResizing;
      cleanup();
      if (wasResizing) {
        commitResize();
      }
    });

    handleEl.addEventListener('touchcancel', () => {
      if (!activeTouch && !isResizing) return;
      cleanup();
      clearResizeMode();
      renderDailyView();
    });

    // --- PC 마우스 전용 ---
    handleEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      activeMouse = true;
      startY = e.clientY;
      origStartMin = timeToMins(item.startTime) ?? 0;
      const rawEnd = timeToMins(item.endTime);
      origEndMin = (rawEnd !== null && rawEnd > origStartMin) ? rawEnd : Math.min(23 * 60 + 59, origStartMin + 60);
      curStartMin = origStartMin;
      curEndMin = origEndMin;
      isResizing = false;

      const onMouseMove = (ev) => {
        if (!activeMouse) return;
        const dy = ev.clientY - startY;
        if (!isResizing && Math.abs(dy) >= 3) beginResize();
        if (isResizing) applyDeltaY(dy);
      };
      const finishMouse = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        window.removeEventListener('blur', cancelMouse);
        cleanup();
      };
      const cancelMouse = () => {
        finishMouse();
        renderDailyView();
      };
      const onMouseUp = (ev) => {
        if (ev.button !== 0) return;
        onMouseMove(ev);
        const wasResizing = isResizing;
        finishMouse();
        if (!wasResizing) openItemModal(item, false);
        else commitResize();
      };
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
      window.addEventListener('blur', cancelMouse);
    });
  }

  /* ==================== DRAG & DROP (PC 마우스 + 모바일 2단계 롱프레스) ==================== */
  function attachDragAndClick(el, item) {
    let startY = 0;
    let startX = 0;
    let origStartMin = timeToMins(item.startTime) || 0;
    let durationMin = item.type === 'event'
      ? Math.max(15, (timeToMins(item.endTime) || (origStartMin + 60)) - origStartMin)
      : 0;
    let isDragging = false;
    let hasMovedInDrag = false;
    let enteredResizeThisTouch = false;
    let longPressTimer = null;
    let resizePressTimer = null;
    let dragBadge = null;
    let newStartMin = origStartMin;
    let activeTouch = false;
    let activeMouse = false;

    let dayDelta = 0;
    let sourceColumn;
    function startDragMode() {
      sourceColumn = el.closest('.day-column');
      dayDelta = 0;
      isDragging = true;
      hasMovedInDrag = false;
      state.isInteractingWithItem = true;
      el.classList.add('is-dragging');
      $('timelineScroll').style.overflowY = 'hidden';
      if (navigator.vibrate) navigator.vibrate(20);
      dragBadge = document.createElement('div');
      dragBadge.className = 'drag-time-badge';
      updateDragBadge(origStartMin);
      document.body.appendChild(dragBadge);
    }

    function updateDragBadge(mins) {
      if (!dragBadge) return;
      const sT = minsToTime(mins);
      if (item.type === 'event') {
        const eT = minsToTime(Math.min(23 * 60 + 55, mins + durationMin));
        const hint = !hasMovedInDrag ? '↕ 이동 · 더 길게 누르면 크기 조절' : ('↕ ' + formatTimeRangeWithDuration(sT, eT));
        dragBadge.textContent = hint;
      } else {
        dragBadge.textContent = formatKoreanTime(sT);
      }
      if (dayDelta) dragBadge.prepend(addDays(sourceColumn.dataset.date, dayDelta).slice(5) + ' · ');
    }

    function cleanupDrag() {
      clearTimeout(longPressTimer);
      clearTimeout(resizePressTimer);
      longPressTimer = null;
      resizePressTimer = null;
      isDragging = false;
      hasMovedInDrag = false;
      activeTouch = false;
      activeMouse = false;
      state.isInteractingWithItem = false;
      $('timelineScroll').style.overflowY = '';
      el.classList.remove('is-dragging');
      el.style.translate = '';
      if (dragBadge) {
        dragBadge.remove();
        dragBadge = null;
      }
    }

    function applyMove(dy, clientX) {
      const bounds = sourceColumn.getBoundingClientRect();
      const index = Array.prototype.indexOf.call(sourceColumn.parentElement.children, sourceColumn);
      const offset = Math.floor((clientX - bounds.left) / bounds.width);
      dayDelta = Math.max(-index, Math.min(timelineDays() - 1 - index, offset));
      el.style.translate = (dayDelta * bounds.width) + 'px';
      const baseMins = (state.showEarlyHours ? 0 : 6) * 60;
      const deltaMins = (dy / HOUR_HEIGHT) * 60;
      const snapped = Math.round((origStartMin + deltaMins) / 15) * 15;
      const maxStart = item.type === 'event' ? Math.max(baseMins, 24 * 60 - durationMin) : 23 * 60 + 45;
      newStartMin = Math.max(baseMins, Math.min(maxStart, snapped));

      if (dayDelta && Math.abs(dy) < 6) newStartMin = origStartMin;
      const visualTop = ((newStartMin - baseMins) / 60) * HOUR_HEIGHT;
      el.style.top = (item.type === 'task' ? visualTop - 1 : visualTop) + 'px';
      updateDragBadge(newStartMin);
    }

    function commitMove() {
      if (dayDelta || newStartMin !== origStartMin) {
        const newStartStr = minsToTime(newStartMin);
        const newEndStr = item.type === 'event'
          ? minsToTime(Math.min(23 * 60 + 59, newStartMin + durationMin))
          : '';
        applyTimeChangeFromTimeline(item, newStartStr, dayDelta && newStartMin === origStartMin ? item.endTime : newEndStr, 'move', dayDelta);
      } else {
        renderDailyView();
      }
    }

    el.addEventListener('contextmenu', (e) => e.preventDefault());

    // --- 모바일 터치 전용 (1단계 260ms: 이동 / 2단계 720ms: 크기 조절 핸들 활성화) ---
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      if (e.target.closest('.concentric-btn')) return;
      if (el.classList.contains('is-resize-mode') && e.target.closest('.ev-resize-handle')) return;
      if (activeResizeCard && activeResizeCard !== el) {
        clearResizeMode();
      }
      activeTouch = true;
      enteredResizeThisTouch = false;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      origStartMin = timeToMins(item.startTime) || 0;
      durationMin = item.type === 'event'
        ? Math.max(15, (timeToMins(item.endTime) || (origStartMin + 60)) - origStartMin)
        : 0;
      newStartMin = origStartMin;
      isDragging = false;
      hasMovedInDrag = false;

      longPressTimer = setTimeout(() => {
        if (activeTouch) startDragMode();
      }, 260);

      if (item.type === 'event') {
        resizePressTimer = setTimeout(() => {
          if (activeTouch && isDragging && !hasMovedInDrag) {
            enteredResizeThisTouch = true;
            cleanupDrag();
            enterResizeMode(el);
          }
        }, 720);
      }
    }, { passive: true });

    el.addEventListener('touchmove', (e) => {
      if (!activeTouch) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;

      if (!isDragging) {
        if (Math.abs(dy) > 10 || Math.abs(dx) > 10) {
          clearTimeout(longPressTimer);
          clearTimeout(resizePressTimer);
          activeTouch = false;
        }
        return;
      }

      if (!hasMovedInDrag && (Math.abs(dy) > 6 || Math.abs(dx) > 6)) {
        hasMovedInDrag = true;
        clearTimeout(resizePressTimer);
      }

      e.stopPropagation();
      e.preventDefault();
      applyMove(dy, e.touches[0].clientX);
    }, { passive: false });

    el.addEventListener('touchend', (e) => {
      if (enteredResizeThisTouch) {
        enteredResizeThisTouch = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!activeTouch && !isDragging) return;
      // 합성 ghost click 방지 (모달 오픈 직후 같은 좌표의 시간/날짜 입력창이 눌리는 버그 해결)
      e.preventDefault();
      e.stopPropagation();
      const wasDragging = isDragging;
      const didMove = hasMovedInDrag;
      cleanupDrag();
      if (!wasDragging) {
        if (el.classList.contains('is-resize-mode')) {
          clearResizeMode();
        } else {
          openItemModal(item, true);
        }
      } else if (didMove) {
        commitMove();
      } else {
        renderDailyView();
      }
    });

    el.addEventListener('touchcancel', () => {
      enteredResizeThisTouch = false;
      if (!activeTouch && !isDragging) return;
      cleanupDrag();
      renderDailyView();
    });

    // --- PC 마우스 전용 ---
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('.concentric-btn') || e.target.closest('.ev-resize-handle')) return;
      activeMouse = true;
      startX = e.clientX;
      startY = e.clientY;
      origStartMin = timeToMins(item.startTime) || 0;
      durationMin = item.type === 'event'
        ? Math.max(15, (timeToMins(item.endTime) || (origStartMin + 60)) - origStartMin)
        : 0;
      newStartMin = origStartMin;
      isDragging = false;
      hasMovedInDrag = false;

      const onMouseMove = (ev) => {
        if (!activeMouse) return;
        const dy = ev.clientY - startY;
        if (!isDragging && (Math.abs(dy) > 6 || (timelineDays() > 1 && Math.abs(ev.clientX - startX) > 6))) {
          hasMovedInDrag = true;
          startDragMode();
        }
        if (isDragging) {
          hasMovedInDrag = true;
          applyMove(dy, ev.clientX);
        }
      };
      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        const wasDragging = isDragging;
        cleanupDrag();
        if (!wasDragging) openItemModal(item, false);
        else commitMove();
      };
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    });
  }

  /* ==================== MONTHLY VIEW (연속 세로 무한 스크롤) ==================== */
  const monthlyScrollState = {
    startMonday: null,
    endMonday: null, // exclusive
    isExtending: false,
    scrollBound: false,
    focusToday: true
  };

  function getMondayOf(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const offset = (d.getDay() + 6) % 7; // 0=월 ... 6=일
    d.setDate(d.getDate() - offset);
    return d;
  }

  function addWeeks(date, weeks) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + weeks * 7);
  }

  function buildMonthWeekRow(mondayDate, todayStr) {
    const row = document.createElement('div');
    row.className = 'm-week-row';
    // 주의 목요일 기준으로 대표 연/월 기록 (스크롤 시 상단 헤더 자동 갱신용)
    const thu = new Date(mondayDate.getFullYear(), mondayDate.getMonth(), mondayDate.getDate() + 3);
    row.dataset.year = thu.getFullYear();
    row.dataset.month = thu.getMonth();
    row.dataset.monday = toDateStr(mondayDate);

    const weekDates = [];
    for (let i = 0; i < 7; i++) {
      weekDates.push(toDateStr(new Date(mondayDate.getFullYear(), mondayDate.getMonth(), mondayDate.getDate() + i)));
    }
    const weekStart = weekDates[0];
    const weekEnd = weekDates[6];

    // 이 주에 걸치는 연속 다일 일정(endDate > date)을 레인별로 배치
    const multiDayPlaced = [];
    const multiDayIds = new Set();
    const daySpanCounts = [0, 0, 0, 0, 0, 0, 0];
    let numLanes = 0;

    if (state.monthlyMode !== '0') {
      const multiEvents = state.items
        .filter(it =>
          isItemVisible(it) &&
          !it.recurrence &&
          it.type === 'event' &&
          it.endDate &&
          it.endDate > it.date &&
          it.date <= weekEnd &&
          it.endDate >= weekStart
        )
        .sort((a, b) => {
          if (a.date !== b.date) return a.date.localeCompare(b.date);
          return b.endDate.localeCompare(a.endDate);
        });

      const laneOccupied = []; // laneOccupied[lane] = [bool x 7]
      multiEvents.forEach(ev => {
        const sCol = ev.date <= weekStart ? 0 : weekDates.indexOf(ev.date);
        const eCol = ev.endDate >= weekEnd ? 6 : weekDates.indexOf(ev.endDate);
        if (sCol < 0 || eCol < 0) return;

        let lane = 0;
        while (true) {
          if (!laneOccupied[lane]) laneOccupied[lane] = [false, false, false, false, false, false, false];
          let conflict = false;
          for (let c = sCol; c <= eCol; c++) {
            if (laneOccupied[lane][c]) { conflict = true; break; }
          }
          if (!conflict) break;
          lane++;
        }
        for (let c = sCol; c <= eCol; c++) {
          laneOccupied[lane][c] = true;
          daySpanCounts[c]++;
        }
        multiDayIds.add(ev.id);
        multiDayPlaced.push({
          ev,
          sCol,
          eCol,
          lane,
          continuesLeft: ev.date < weekStart,
          continuesRight: ev.endDate > weekEnd
        });
      });
      numLanes = laneOccupied.length;
    }

    for (let i = 0; i < 7; i++) {
      const d = new Date(mondayDate.getFullYear(), mondayDate.getMonth(), mondayDate.getDate() + i);
      const dateStr = weekDates[i];
      const isToday = dateStr === todayStr;
      if (isToday) {
        row.dataset.hasToday = 'true';
      }
      const dow = d.getDay();
      const dayOfMonth = d.getDate();

      // 홀수/짝수 월 미세 배경 구분 + 매월 1~7일 상단 경계선으로 월 구분
      const isAltMonth = d.getMonth() % 2 === 1;
      const isFirstWeekOfMonth = dayOfMonth <= 7;
      const isMonthFirstDay = dayOfMonth === 1;

      const cell = document.createElement('div');
      cell.className =
        'm-cell mode-' + state.monthlyMode +
        (isAltMonth ? ' alt-month' : '') +
        (isFirstWeekOfMonth ? ' month-start-top' : '') +
        (isMonthFirstDay && i > 0 ? ' month-start-left' : '');

      if (isMonthFirstDay) {
        cell.dataset.monthAnchor = d.getFullYear() + '-' + d.getMonth();
      }

      cell.addEventListener('click', () => openDailyView(dateStr));

      const top = document.createElement('div');
      top.className = 'm-day-top';

      if (isMonthFirstDay) {
        const mTag = document.createElement('span');
        mTag.className = 'm-month-tag';
        mTag.textContent = (d.getMonth() + 1) + '월';
        top.appendChild(mTag);
      }

      const numSpan = document.createElement('span');
      numSpan.className = 'm-day-num' + (dow === 6 ? ' sat' : dow === 0 ? ' sun' : '') + (isToday ? ' is-today' : '');
      numSpan.textContent = dayOfMonth;
      top.appendChild(numSpan);
      cell.appendChild(top);

      if (numLanes > 0) {
        const spacer = document.createElement('div');
        spacer.className = 'm-span-spacer';
        spacer.style.height = 'calc(' + numLanes + ' * var(--m-span-row-h))';
        cell.appendChild(spacer);
      }

      if (state.monthlyMode !== '0') {
        const dayItems = getItemsForDate(dateStr).filter(it => !multiDayIds.has(it.id));

        // 정렬: 1) 종일 일정 최상단 -> 2) 시간 지정 일정/할일 (시간순) -> 3) 시간 미지정 할일
        const allDayEvents = dayItems.filter(it => it.type === 'event' && (it.isAllDay || !it.startTime));
        const rest = dayItems
          .filter(it => !(it.type === 'event' && (it.isAllDay || !it.startTime)))
          .sort((a, b) => (timeToMins(a.startTime) ?? 9999) - (timeToMins(b.startTime) ?? 9999));

        const ordered = allDayEvents.concat(rest);
        const limit = state.monthlyMode === '3' ? Math.max(0, 3 - daySpanCounts[i]) : ordered.length;
        const visibleList = ordered.slice(0, limit);

        visibleList.forEach(it => {
          if (it.type === 'event' && (it.isAllDay || !it.startTime)) {
            const cat = getEventCategory(it.categoryId);
            const bg = cat.allDayColor || cat.color;
            const pill = document.createElement('div');
            pill.className = 'm-allday-pill';
            pill.style.background = bg;
            pill.style.color = getContrastTextColor(bg);
            pill.style.border = '1px solid ' + cat.color;
            pill.textContent = it.title;
            cell.appendChild(pill);
          } else if (it.type === 'event') {
            const cat = getEventCategory(it.categoryId);
            const isHighlightCat =
              cat.id === 'ev7' || cat.id === 'ev8' ||
              /^(appt|important)$/i.test((cat.name || '').trim());
            const rowEl = document.createElement('div');
            rowEl.className = 'm-item-row' + (isHighlightCat ? ' m-item-filled' : '');
            if (isHighlightCat) {
              const fillBg = cat.allDayColor || hexToRgba(cat.color, 0.25);
              rowEl.style.background = fillBg;
              rowEl.style.color = getContrastTextColor(fillBg);
            }
            rowEl.innerHTML =
              '<span class="m-ev-bar" style="background:' + cat.color + '"></span>' +
              '<span class="m-item-text">' + escapeHtml(it.title) + '</span>';
            cell.appendChild(rowEl);
          } else {
            const rowEl = document.createElement('div');
            rowEl.className = 'm-item-row' + (it.completed ? ' completed' : '');
            rowEl.innerHTML =
              '<span class="m-tk-dot' + (it.completed ? ' checked' : '') + '"></span>' +
              '<span class="m-item-text">' + escapeHtml(it.title) + '</span>';
            cell.appendChild(rowEl);
          }
        });

        if (ordered.length > limit) {
          const more = document.createElement('div');
          more.className = 'm-more-label';
          more.textContent = '+' + (ordered.length - limit);
          cell.appendChild(more);
        }
      }

      row.appendChild(cell);
    }

    // 연속 다일 일정 캡슐 오버레이 레이어 추가
    if (multiDayPlaced.length > 0) {
      const spanLayer = document.createElement('div');
      spanLayer.className = 'm-span-layer';
      multiDayPlaced.forEach(entry => {
        const cat = getEventCategory(entry.ev.categoryId);
        const bg = cat.allDayColor || cat.color;
        const pill = document.createElement('div');
        pill.className = 'm-span-pill' +
          (entry.continuesLeft ? ' cont-left' : '') +
          (entry.continuesRight ? ' cont-right' : '');
        pill.style.gridColumn = (entry.sCol + 1) + ' / ' + (entry.eCol + 2);
        pill.style.gridRow = String(entry.lane + 1);
        pill.style.background = bg;
        pill.style.color = getContrastTextColor(bg);
        pill.style.border = '1px solid ' + cat.color;
        pill.textContent = entry.ev.title;
        pill.title = entry.ev.title + ' (' + entry.ev.date + ' ~ ' + entry.ev.endDate + ')';
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          openItemModal(entry.ev, false);
        });
        spanLayer.appendChild(pill);
      });
      row.appendChild(spanLayer);
    }

    return row;
  }

  function renderMonthlyView() {
    const grid = $('monthlyGrid');
    const scroller = $('monthlyGridScroll');
    grid.innerHTML = '';

    const todayStr = toDateStr(new Date());
    const anchorFirst = new Date(state.monthlyYear, state.monthlyMonth, 1);
    const anchorMonday = getMondayOf(anchorFirst);

    // 기준 월 앞 8주 ~ 뒤 16주 (총 24주 ≈ 6개월) 초기 렌더링
    monthlyScrollState.startMonday = addWeeks(anchorMonday, -8);
    monthlyScrollState.endMonday = addWeeks(anchorMonday, 16);

    const frag = document.createDocumentFragment();
    let cur = new Date(monthlyScrollState.startMonday);
    while (cur < monthlyScrollState.endMonday) {
      frag.appendChild(buildMonthWeekRow(cur, todayStr));
      cur = addWeeks(cur, 1);
    }
    grid.appendChild(frag);

    // 오늘이 있는 주가 위에서 두 번째 행에 오도록 스크롤 (또는 지정 월 1일 주)
    const shouldFocusToday = monthlyScrollState.focusToday;
    monthlyScrollState.focusToday = false;
    const applyMonthlyScroll = () => {
      if (shouldFocusToday) {
        if (!scrollMonthlyToToday(false)) {
          scrollMonthlyTo(state.monthlyYear, state.monthlyMonth, false);
        }
      } else {
        scrollMonthlyTo(state.monthlyYear, state.monthlyMonth, false);
      }
    };
    applyMonthlyScroll();
    requestAnimationFrame(applyMonthlyScroll);

    if (!monthlyScrollState.scrollBound) {
      monthlyScrollState.scrollBound = true;
      scroller.addEventListener('scroll', handleMonthlyScroll, { passive: true });
    }
  }

  function scrollMonthlyToToday(smooth) {
    const scroller = $('monthlyGridScroll');
    const todayRow = scroller.querySelector('.m-week-row[data-has-today="true"]');
    if (todayRow) {
      const targetRow = todayRow.previousElementSibling || todayRow;
      scroller.scrollTo({
        top: targetRow.offsetTop,
        behavior: smooth ? 'smooth' : 'auto'
      });
      const now = new Date();
      state.monthlyYear = now.getFullYear();
      state.monthlyMonth = now.getMonth();
      $('headerMonth').textContent = (state.monthlyMonth + 1) + '월';
      $('headerYear').textContent = state.monthlyYear;
      return true;
    }
    return false;
  }

  function scrollMonthlyTo(year, month, smooth) {
    const scroller = $('monthlyGridScroll');
    const anchorCell = scroller.querySelector('[data-month-anchor="' + year + '-' + month + '"]');
    if (anchorCell) {
      const weekRow = anchorCell.closest('.m-week-row');
      if (weekRow) {
        scroller.scrollTo({
          top: weekRow.offsetTop,
          behavior: smooth ? 'smooth' : 'auto'
        });
        return true;
      }
    }
    return false;
  }

  function handleMonthlyScroll() {
    if (state.view !== 'monthly' || monthlyScrollState.isExtending) return;
    const scroller = $('monthlyGridScroll');
    const grid = $('monthlyGrid');
    const todayStr = toDateStr(new Date());

    // 1) 아래쪽 끝에 가까워지면 8주 추가
    if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 360) {
      monthlyScrollState.isExtending = true;
      const frag = document.createDocumentFragment();
      let cur = new Date(monthlyScrollState.endMonday);
      const nextEnd = addWeeks(cur, 8);
      while (cur < nextEnd) {
        frag.appendChild(buildMonthWeekRow(cur, todayStr));
        cur = addWeeks(cur, 1);
      }
      monthlyScrollState.endMonday = nextEnd;
      grid.appendChild(frag);
      monthlyScrollState.isExtending = false;
    }

    // 2) 위쪽 끝에 가까워지면 이전 8주 추가 (스크롤 위치 유지)
    if (scroller.scrollTop < 260) {
      monthlyScrollState.isExtending = true;
      const oldHeight = scroller.scrollHeight;
      const frag = document.createDocumentFragment();
      const newStart = addWeeks(monthlyScrollState.startMonday, -8);
      let cur = new Date(newStart);
      while (cur < monthlyScrollState.startMonday) {
        frag.appendChild(buildMonthWeekRow(cur, todayStr));
        cur = addWeeks(cur, 1);
      }
      monthlyScrollState.startMonday = newStart;
      grid.insertBefore(frag, grid.firstChild);
      scroller.scrollTop += (scroller.scrollHeight - oldHeight);
      monthlyScrollState.isExtending = false;
    }

    // 3) 현재 화면 상단 근처의 주를 기준으로 헤더 월/연도 자동 업데이트
    const probeY = scroller.scrollTop + 72;
    const rows = grid.children;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.offsetTop + r.offsetHeight >= probeY) {
        const y = parseInt(r.dataset.year, 10);
        const m = parseInt(r.dataset.month, 10);
        if (y !== state.monthlyYear || m !== state.monthlyMonth) {
          state.monthlyYear = y;
          state.monthlyMonth = m;
          $('headerMonth').textContent = (m + 1) + '월';
          $('headerYear').textContent = y;
        }
        break;
      }
    }
  }

  /* ==================== TASK COMPLETE TOGGLE ==================== */
  function handleToggleTask(task) {
    const nextCompleted = !task.completed;
    const nowIso = nextCompleted ? new Date().toISOString() : '';
    const master = task._master || task;
    const occDate = task._isRecurring ? task._occurrenceDate : '';

    submitChanges('저장되었습니다.', {
      fn: 'toggleTaskComplete', id: master.id, args: [nextCompleted, nowIso, occDate]
    });
  }

  /* ==================== ITEM MODAL (이미지 6) ==================== */
  let notifyTimeManuallyEdited = false;

  function getDefaultTaskCategoryId() {
    const list = state.settings.taskCategories || [];
    const todo = list.find(c => c.id === 'tk5') || list.find(c => /^to\s*do$/i.test((c.name || '').trim()));
    return (todo || list[0] || { id: 'tk5' }).id;
  }

  /* Numeric [HH] : [MM] [AM/PM] Time Input Helpers */
  function setTimeGroupValue(groupId, hhmm) {
    const group = $(groupId);
    if (!group) return;
    const hInput = group.querySelector('.time-num-h');
    const mInput = group.querySelector('.time-num-m');
    const ampmBtn = group.querySelector('.time-ampm-btn');
    const hidden = $(group.dataset.target);
    group.classList.remove('is-invalid');

    const mins = timeToMins(hhmm);
    if (mins === null) {
      hInput.value = '';
      mInput.value = '';
      ampmBtn.dataset.ampm = 'AM';
      ampmBtn.textContent = '오전';
      if (hidden) hidden.value = '';
      return;
    }
    const h24 = Math.floor(mins / 60);
    const m = mins % 60;
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    hInput.value = pad2(h12);
    mInput.value = pad2(m);
    ampmBtn.dataset.ampm = ampm;
    ampmBtn.textContent = ampm === 'PM' ? '오후' : '오전';
    if (hidden) hidden.value = `${pad2(h24)}:${pad2(m)}`;
  }

  function readTimeGroup(groupId, normalizeUI = false) {
    const group = $(groupId);
    if (!group) return { valid: false, value: '', error: '시간 입력 오류' };
    const hInput = group.querySelector('.time-num-h');
    const mInput = group.querySelector('.time-num-m');
    const ampmBtn = group.querySelector('.time-ampm-btn');
    const hidden = $(group.dataset.target);

    const rawH = hInput.value.trim();
    const rawM = mInput.value.trim();
    if (!rawH && !rawM) {
      if (hidden) hidden.value = '';
      group.classList.remove('is-invalid');
      return { valid: false, empty: true, value: '', error: '시간을 입력해주세요.' };
    }
    const hNum = parseInt(rawH, 10);
    const mNum = rawM === '' ? 0 : parseInt(rawM, 10);
    if (isNaN(hNum) || hNum < 1 || hNum > 12 || isNaN(mNum) || mNum < 0 || mNum > 59) {
      if (normalizeUI) group.classList.add('is-invalid');
      return { valid: false, value: '', error: '시간은 1~12시, 분은 00~59분 사이로 입력해주세요.' };
    }
    const ampm = ampmBtn.dataset.ampm === 'PM' ? 'PM' : 'AM';
    let h24 = hNum % 12;
    if (ampm === 'PM') h24 += 12;
    const formatted = `${pad2(h24)}:${pad2(mNum)}`;
    if (hidden) hidden.value = formatted;
    group.classList.remove('is-invalid');
    if (normalizeUI) {
      hInput.value = pad2(hNum);
      mInput.value = pad2(mNum);
    }
    return { valid: true, value: formatted };
  }

  function bindTimeGroup(groupId, onCommit) {
    const group = $(groupId);
    if (!group) return;
    const hInput = group.querySelector('.time-num-h');
    const mInput = group.querySelector('.time-num-m');
    const ampmBtn = group.querySelector('.time-ampm-btn');

    const selectOnFocus = (e) => {
      try { e.target.select(); } catch (_) {}
    };
    hInput.addEventListener('focus', selectOnFocus);
    mInput.addEventListener('focus', selectOnFocus);

    hInput.addEventListener('input', () => {
      const digits = hInput.value.replace(/\D/g, '').slice(0, 2);
      hInput.value = digits;
      group.classList.remove('is-invalid');
      if (digits.length === 2) {
        const hNum = parseInt(digits, 10);
        if (hNum >= 1 && hNum <= 12) {
          mInput.focus();
          mInput.select();
        }
      }
      if (readTimeGroup(groupId, false).valid && digits.length === 2 && mInput.value.trim().length === 2) {
        if (onCommit) onCommit();
      }
    });

    mInput.addEventListener('input', () => {
      const digits = mInput.value.replace(/\D/g, '').slice(0, 2);
      mInput.value = digits;
      group.classList.remove('is-invalid');
      if (digits.length === 2 && readTimeGroup(groupId, false).valid) {
        if (onCommit) onCommit();
      }
    });

    const handleBlur = () => {
      const res = readTimeGroup(groupId, true);
      if (res.valid && onCommit) onCommit();
    };
    hInput.addEventListener('blur', handleBlur);
    mInput.addEventListener('blur', handleBlur);

    ampmBtn.addEventListener('click', () => {
      const next = ampmBtn.dataset.ampm === 'PM' ? 'AM' : 'PM';
      ampmBtn.dataset.ampm = next;
      ampmBtn.textContent = next === 'PM' ? '오후' : '오전';
      const res = readTimeGroup(groupId, true);
      if (res.valid && onCommit) onCommit();
    });
  }

  function openNewItemModal(preset = {}) {
    const startT = preset.startTime !== undefined ? preset.startTime : '09:00';
    const newItem = {
      id: '',
      type: preset.type || 'event',
      title: '',
      memo: '',
      date: preset.date || state.selectedDate,
      endDate: preset.endDate || preset.date || state.selectedDate,
      startTime: startT,
      endTime: preset.endTime !== undefined ? preset.endTime : '10:00',
      isAllDay: !!preset.isAllDay,
      categoryId: preset.type === 'task' ? getDefaultTaskCategoryId() : state.settings.eventCategories[0].id,
      completed: false,
      completedAt: '',
      notifyEnabled: true,
      notifyTime: shiftTimeMins(startT, -10),
      recurrence: null,
      completedDates: {},
      excludedDates: [],
      notifiedDates: []
    };
    openItemModal(newItem, false);
  }

  function openItemModal(item, fromTouch = false) {
    const master = item._master || item;
    notifyTimeManuallyEdited = false;
    state.editingItem = Object.assign({}, master, {
      recurrence: master.recurrence ? JSON.parse(JSON.stringify(master.recurrence)) : null,
      completedDates: master.completedDates ? Object.assign({}, master.completedDates) : {},
      excludedDates: master.excludedDates ? master.excludedDates.slice() : [],
      notifiedDates: master.notifiedDates ? master.notifiedDates.slice() : [],
      completed: item.completed,
      completedAt: item.completedAt,
      _occurrenceDate: item._occurrenceDate || item.date,
      _origMasterDate: master.date,
      _isRecurring: !!master.recurrence
    });
    const backdrop = $('itemModalBackdrop');
    backdrop.classList.remove('hidden');
    if (fromTouch) {
      backdrop.style.pointerEvents = 'none';
      setTimeout(() => { backdrop.style.pointerEvents = ''; }, 240);
    }
    syncItemModalUI();
    if (!item.id) {
      setTimeout(() => $('inputTitle').focus(), 80);
    }
  }

  function closeItemModal() {
    $('itemModalBackdrop').classList.add('hidden');
    state.editingItem = null;
  }

  function syncRecurrenceUI() {
    const it = state.editingItem;
    if (!it) return;
    const rec = it.recurrence;
    const quick = $('inputRecurrenceQuick');
    const summaryRow = $('recurrenceSummaryRow');
    const editChip = $('btnEditRecurrence');

    if (!rec) {
      quick.value = 'none';
      summaryRow.classList.add('hidden');
      editChip.classList.add('hidden');
    } else {
      const isSimple = (rec.interval === 1 && rec.endType === 'never' &&
        (rec.freq !== 'weekly' || !rec.weekdays || rec.weekdays.length <= 1));
      quick.value = isSimple ? rec.freq : 'custom';
      $('recurrenceSummaryText').textContent = '↻ ' + formatRecurrenceSummary(rec);
      summaryRow.classList.remove('hidden');
      editChip.classList.remove('hidden');
    }

    const showEndDate = it.type !== 'task' && !rec;
    $('endDateSep').classList.toggle('hidden', !showEndDate);
    $('inputEndDate').classList.toggle('hidden', !showEndDate);
  }

  function openRecurrenceModal() {
    const it = state.editingItem;
    if (!it) return;
    const baseDate = parseDateStr($('inputDate').value || it.date || state.selectedDate);
    const defaultDow = baseDate.getDay();

    const rec = it.recurrence || {
      freq: 'weekly',
      interval: 1,
      weekdays: [defaultDow],
      endType: 'never',
      endDate: addDays($('inputDate').value || state.selectedDate, 90),
      count: 10
    };

    $('recInterval').value = rec.interval || 1;
    $('recFreq').value = rec.freq || 'weekly';

    const activeDays = (rec.weekdays && rec.weekdays.length) ? rec.weekdays : [defaultDow];
    document.querySelectorAll('#recWeekdays .rec-day-chip').forEach(btn => {
      const dow = parseInt(btn.dataset.dow, 10);
      btn.classList.toggle('selected', activeDays.includes(dow));
    });

    const endType = rec.endType || 'never';
    document.querySelectorAll('input[name="recEndType"]').forEach(r => {
      r.checked = (r.value === endType);
    });
    $('recEndDate').value = rec.endDate || addDays($('inputDate').value || state.selectedDate, 90);
    $('recCount').value = rec.count || 10;

    updateRecModalFieldStates();
    $('recModalBackdrop').classList.remove('hidden');
  }

  function updateRecModalFieldStates() {
    const freq = $('recFreq').value;
    $('recWeekdaysSection').classList.toggle('hidden', freq !== 'weekly');

    const endType = document.querySelector('input[name="recEndType"]:checked')?.value || 'never';
    $('recEndDate').disabled = (endType !== 'on');
    $('recCount').disabled = (endType !== 'after');
  }

  function closeRecurrenceModal() {
    $('recModalBackdrop').classList.add('hidden');
    syncRecurrenceUI();
  }

  function applyRecurrenceModal() {
    if (!state.editingItem) return;
    const freq = $('recFreq').value;
    const interval = Math.max(1, parseInt($('recInterval').value, 10) || 1);
    const weekdays = [];
    document.querySelectorAll('#recWeekdays .rec-day-chip.selected').forEach(btn => {
      weekdays.push(parseInt(btn.dataset.dow, 10));
    });
    if (freq === 'weekly' && weekdays.length === 0) {
      const baseDate = parseDateStr($('inputDate').value || state.editingItem.date || state.selectedDate);
      weekdays.push(baseDate.getDay());
    }

    const endType = document.querySelector('input[name="recEndType"]:checked')?.value || 'never';
    state.editingItem.recurrence = {
      freq: freq,
      interval: interval,
      weekdays: freq === 'weekly' ? weekdays : [],
      endType: endType,
      endDate: endType === 'on' ? $('recEndDate').value : '',
      count: endType === 'after' ? Math.max(1, parseInt($('recCount').value, 10) || 1) : 0
    };

    $('recModalBackdrop').classList.add('hidden');
    syncRecurrenceUI();
  }

  function syncItemModalUI() {
    const it = state.editingItem;
    if (!it) return;

    const isTask = it.type === 'task';
    document.querySelectorAll('#typeSegment .seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.type === it.type);
    });

    $('inputTitle').value = it.title || '';
    $('inputMemo').value = it.memo || '';
    $('inputAllDay').checked = !!it.isAllDay;
    $('labelAllDay').textContent = isTask ? '시간 미지정 (종일)' : '종일';

    const displayDate = (it._isRecurring && it._occurrenceDate) ? it._occurrenceDate : (it.date || state.selectedDate);
    $('inputDate').value = displayDate;
    $('inputDate').dataset.prevDate = displayDate;
    $('inputEndDate').value = it._isRecurring ? displayDate : (it.endDate || displayDate);
    setTimeGroupValue('startTimeGroup', it.startTime || '09:00');
    setTimeGroupValue('endTimeGroup', it.endTime || '10:00');

    $('inputNotifyEnabled').checked = !!it.notifyEnabled;
    setTimeGroupValue('notifyTimeGroup', it.notifyTime || shiftTimeMins(it.startTime || '09:00', -10));

    // Task completion UI
    $('modalTaskCheck').classList.toggle('hidden', !isTask);
    $('modalEventDot').classList.toggle('hidden', isTask);
    $('modalTaskCheck').classList.toggle('checked', !!it.completed);

    if (isTask && it.completed && it.completedAt) {
      $('rowCompletedAt').classList.remove('hidden');
      $('textCompletedAt').textContent = formatCompletedTimestamp(it.completedAt);
    } else {
      $('rowCompletedAt').classList.add('hidden');
    }

    // 날짜 범위(시작일~종료일): 반복이 아닌 일정에서는 종일 여부와 무관하게 항상 표시 (연휴/공휴일/다일 일정)
    const showEndDate = !isTask && !it.recurrence;
    $('endDateSep').classList.toggle('hidden', !showEndDate);
    $('inputEndDate').classList.toggle('hidden', !showEndDate);

    $('rowTime').classList.toggle('hidden', !!it.isAllDay);
    $('endTimeSep').classList.toggle('hidden', isTask);
    $('endTimeGroup').classList.toggle('hidden', isTask);
    $('durationBadge').classList.toggle('hidden', isTask);

    syncRecurrenceUI();

    // Category dropdown
    $('labelCategory').textContent = isTask ? '리마인더 리스트' : '일정 분류';
    const sel = $('inputCategory');
    sel.innerHTML = '';
    const list = isTask ? state.settings.taskCategories : state.settings.eventCategories;
    list.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.name;
      sel.appendChild(opt);
    });
    if (list.some(c => c.id === it.categoryId)) {
      sel.value = it.categoryId;
    } else {
      const fallbackId = isTask ? getDefaultTaskCategoryId() : list[0].id;
      sel.value = fallbackId;
      it.categoryId = fallbackId;
    }

    updateCategoryColorIndicator();
    updateDurationBadge();

    // Delete button
    $('btnDeleteItem').classList.toggle('hidden', !it.id);
  }

  function updateCategoryColorIndicator() {
    const it = state.editingItem;
    if (!it) return;
    if (it.type === 'task') {
      $('categoryColorPreview').style.background = '#A9A6A9';
    } else {
      const cat = getEventCategory($('inputCategory').value);
      const color = $('inputAllDay').checked ? (cat.allDayColor || cat.color) : cat.color;
      $('categoryColorPreview').style.background = color;
      $('modalEventDot').style.background = color;
    }
  }

  function updateDurationBadge() {
    const dur = formatDuration($('inputStartTime').value, $('inputEndTime').value);
    $('durationBadge').textContent = dur || '';
  }

  /* ==================== Recurrence Scope Modal (이 항목만 / 이후 모든 항목 / 전체) ==================== */
  let scopeResolve = null;

  function askRecurrenceScope(mode, occDate, moveTo = '') {
    return new Promise((resolve) => {
      scopeResolve = resolve;
      const backdrop = $('recScopeModalBackdrop');
      const dialog = backdrop.querySelector('.scope-dialog');
      const isDelete = mode === 'delete';

      dialog.classList.toggle('is-delete', isDelete);
      $('recScopeTitle').textContent = isDelete ? '반복 항목 삭제' : '반복 항목 수정';
      $('recScopeDesc').textContent = (occDate ? occDate + ' 항목입니다. ' : '') +
        (isDelete ? '어느 범위까지 삭제할까요?' : '변경 사항을 어느 범위까지 적용할까요?');

      const btnThisSub = $('btnScopeThis').querySelector('.scope-opt-sub');
      const btnFolSub = $('btnScopeFollowing').querySelector('.scope-opt-sub');
      const btnAllSub = $('btnScopeAll').querySelector('.scope-opt-sub');
      btnThisSub.textContent = isDelete ? '이 날짜의 항목만 삭제합니다' : '이 날짜의 항목만 별개로 수정합니다';
      btnFolSub.textContent = isDelete ? '이 날짜부터 이후 모든 항목을 삭제합니다' : '이 날짜부터 이후 모든 항목에 일괄 적용합니다';
      btnAllSub.textContent = isDelete ? '과거 포함 모든 반복 항목을 삭제합니다' : '과거 포함 전체 반복 항목에 적용합니다';

      $('btnScopeFollowing').classList.toggle('hidden', !!moveTo);
      $('btnScopeAll').classList.toggle('hidden', !!moveTo);
      if (moveTo) $('recScopeDesc').textContent = occDate + ' 항목만 ' + moveTo + '로 옮길까요?';
      backdrop.classList.remove('hidden');
    });
  }

  function closeRecurrenceScope(choice) {
    $('recScopeModalBackdrop').classList.add('hidden');
    if (scopeResolve) {
      const fn = scopeResolve;
      scopeResolve = null;
      fn(choice);
    }
  }

  async function handleSaveItem() {
    const it = state.editingItem;
    if (!it) return;

    const title = $('inputTitle').value.trim();
    if (!title) {
      showToast('제목을 입력해주세요.');
      $('inputTitle').focus();
      return;
    }

    const isAllDay = $('inputAllDay').checked;
    let startTimeVal = '';
    let endTimeVal = '';
    let notifyTimeVal = '';

    if (!isAllDay) {
      const startRes = readTimeGroup('startTimeGroup', true);
      if (!startRes.valid) {
        showToast(startRes.error || '시작 시간을 확인해주세요.');
        $('startTimeGroup').querySelector('.time-num-h').focus();
        return;
      }
      startTimeVal = startRes.value;

      if (it.type !== 'task') {
        const endRes = readTimeGroup('endTimeGroup', true);
        if (!endRes.valid) {
          showToast(endRes.error || '종료 시간을 확인해주세요.');
          $('endTimeGroup').querySelector('.time-num-h').focus();
          return;
        }
        endTimeVal = endRes.value;
        if (timeToMins(endTimeVal) <= timeToMins(startTimeVal)) {
          $('endTimeGroup').classList.add('is-invalid');
          showToast('종료 시간은 시작 시간보다 뒤여야 합니다.');
          $('endTimeGroup').querySelector('.time-num-h').focus();
          return;
        }
      }
    }

    const notifyEnabled = $('inputNotifyEnabled').checked;
    const notifyRes = readTimeGroup('notifyTimeGroup', true);
    if (notifyEnabled && !notifyRes.valid) {
      showToast(notifyRes.error || '알림 시간을 확인해주세요.');
      $('notifyTimeGroup').querySelector('.time-num-h').focus();
      return;
    }
    notifyTimeVal = notifyRes.valid ? notifyRes.value : shiftTimeMins(startTimeVal || '09:00', -10);

    const dateVal = $('inputDate').value || state.selectedDate;
    let endDateVal = (it.type === 'task' || it.recurrence) ? dateVal : ($('inputEndDate').value || dateVal);
    if (endDateVal < dateVal) endDateVal = dateVal;

    const completedDates = Object.assign({}, it.completedDates || {});
    if (it.type === 'task' && it.recurrence && it._occurrenceDate) {
      if (it.completed) completedDates[it._occurrenceDate] = it.completedAt || new Date().toISOString();
      else delete completedDates[it._occurrenceDate];
    }

    const basePayload = {
      id: it.id || '',
      type: it.type,
      title: title,
      memo: $('inputMemo').value.trim(),
      date: dateVal,
      endDate: endDateVal,
      startTime: isAllDay ? '' : startTimeVal,
      endTime: (isAllDay || it.type === 'task') ? '' : endTimeVal,
      isAllDay: isAllDay,
      categoryId: $('inputCategory').value,
      completed: (it.type === 'task' && !it.recurrence) ? !!it.completed : false,
      completedAt: (it.type === 'task' && !it.recurrence && it.completed) ? (it.completedAt || new Date().toISOString()) : '',
      notifyEnabled: notifyEnabled,
      notifyTime: notifyTimeVal,
      notified: it.notified || false,
      recurrence: it.recurrence || null,
      completedDates: completedDates,
      excludedDates: it.excludedDates || [],
      notifiedDates: it.notifiedDates || []
    };

    // 기존 반복 항목 수정 시 범위 선택 (이 항목만 / 이후 모든 항목 / 전체)
    if (it.id && it._isRecurring && it._occurrenceDate) {
      const occDate = it._occurrenceDate;
      const origMasterDate = it._origMasterDate || it.date;
      const scope = await askRecurrenceScope('edit', occDate);
      if (!scope) return;

      const master = state.items.find(x => x.id === it.id);
      closeItemModal();

      if (scope === 'this') {
        const singlePayload = Object.assign({}, basePayload, {
          id: '',
          date: dateVal,
          endDate: it.type === 'task' ? dateVal : ($('inputEndDate').value >= dateVal ? $('inputEndDate').value : dateVal),
          recurrence: null,
          completed: it.type === 'task' ? !!it.completed : false,
          completedAt: (it.type === 'task' && it.completed) ? (it.completedAt || new Date().toISOString()) : '',
          completedDates: {},
          excludedDates: [],
          notifiedDates: []
        });

        submitChanges('이 항목만 별개로 수정되었습니다.', saveChange(singlePayload),
          { fn: 'excludeOccurrence', id: it.id, args: [occDate] });
        return;
      }

      if (scope === 'following' && master && occDate > origMasterDate) {
        // 1) 기존 반복은 전날까지로 종료
        const prevDay = addDays(occDate, -1);
        const updatedOldMaster = Object.assign({}, master, {
          recurrence: Object.assign({}, master.recurrence, {
            endType: 'on',
            endDate: prevDay,
            count: 0
          })
        });
        // 2) 이 날짜부터 새로운 반복 시리즈 시작
        const newCompDates = {};
        Object.keys(completedDates).forEach(k => { if (k >= occDate) newCompDates[k] = completedDates[k]; });
        const newExclDates = (it.excludedDates || []).filter(k => k >= occDate);
        const newSeriesPayload = Object.assign({}, basePayload, {
          id: '',
          date: dateVal,
          endDate: dateVal,
          completedDates: newCompDates,
          excludedDates: newExclDates,
          notifiedDates: []
        });

        submitChanges('이후 모든 항목에 일괄 적용되었습니다.',
          saveChange(newSeriesPayload), saveChange(updatedOldMaster));
        return;
      }

      // 'all' 또는 첫 번째 반복 날짜에서 'following' 선택 시 원본 마스터 직접 수정
      if (scope === 'all' && dateVal === occDate) {
        basePayload.date = origMasterDate;
        basePayload.endDate = origMasterDate;
      }
      basePayload.id = it.id;
    } else {
      closeItemModal();
    }
    submitChanges('저장되었습니다.', saveChange(basePayload));
  }

  async function handleDeleteItem() {
    const it = state.editingItem;
    if (!it || !it.id) return;

    let targetId = it.id;
    if (it._isRecurring && it._occurrenceDate) {
      const occDate = it._occurrenceDate;
      const origMasterDate = it._origMasterDate || it.date;
      const scope = await askRecurrenceScope('delete', occDate);
      if (!scope) return;

      targetId = it.id;
      const master = state.items.find(x => x.id === targetId);
      closeItemModal();

      if (scope === 'this') {
        submitChanges('이 날짜 항목만 삭제되었습니다.',
          { fn: 'excludeOccurrence', id: targetId, args: [occDate] });
        return;
      }

      if (scope === 'following' && master && occDate > origMasterDate) {
        const prevDay = addDays(occDate, -1);
        const updatedMaster = Object.assign({}, master, {
          recurrence: Object.assign({}, master.recurrence, {
            endType: 'on',
            endDate: prevDay,
            count: 0
          })
        });
        submitChanges('이후 모든 반복 항목이 삭제되었습니다.', saveChange(updatedMaster));
        return;
      }
    } else {
      if (!confirm('이 항목을 삭제할까요?')) return;
      closeItemModal();
    }
    submitChanges('삭제되었습니다.', { fn: 'deleteItem', id: targetId });
  }

  /* ==================== DRAWER & FILTERS ==================== */
  function openDrawer() {
    $('drawerBackdrop').classList.remove('hidden');
    $('sideDrawer').classList.add('open');
  }

  function closeDrawer() {
    $('drawerBackdrop').classList.add('hidden');
    $('sideDrawer').classList.remove('open');
  }

  function renderDrawerFilters() {
    const wrap = $('drawerFilterList');
    wrap.innerHTML = '';

    const evTitle = document.createElement('div');
    evTitle.className = 'filter-group-title';
    evTitle.textContent = '일정';
    wrap.appendChild(evTitle);

    state.settings.eventCategories.forEach(cat => {
      const label = document.createElement('label');
      label.className = 'filter-check-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !state.hiddenCategories.has(cat.id);
      cb.addEventListener('change', () => {
        if (cb.checked) state.hiddenCategories.delete(cat.id);
        else state.hiddenCategories.add(cat.id);
        renderAll();
      });
      const swatch = document.createElement('span');
      swatch.className = 'filter-swatch';
      swatch.style.background = cat.color;
      label.appendChild(cb);
      label.appendChild(swatch);
      label.appendChild(document.createTextNode(cat.name));
      wrap.appendChild(label);
    });

    const tkTitle = document.createElement('div');
    tkTitle.className = 'filter-group-title';
    tkTitle.textContent = '할일';
    wrap.appendChild(tkTitle);

    state.settings.taskCategories.forEach(cat => {
      const label = document.createElement('label');
      label.className = 'filter-check-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !state.hiddenCategories.has(cat.id);
      cb.addEventListener('change', () => {
        if (cb.checked) state.hiddenCategories.delete(cat.id);
        else state.hiddenCategories.add(cat.id);
        renderAll();
      });
      const swatch = document.createElement('span');
      swatch.className = 'filter-swatch';
      swatch.style.background = '#A9A6A9';
      swatch.style.borderRadius = '50%';
      label.appendChild(cb);
      label.appendChild(swatch);
      label.appendChild(document.createTextNode(cat.name));
      wrap.appendChild(label);
    });
  }

  /* ==================== SETTINGS MODAL ==================== */
  function openSettingsModal() {
    closeDrawer();
    $('settingsModalBackdrop').classList.remove('hidden');

    // Event categories (5개)
    const evWrap = $('settingsEventCats');
    evWrap.innerHTML = '';
    state.settings.eventCategories.forEach((cat, idx) => {
      const row = document.createElement('div');
      row.className = 'settings-ev-row';
      row.innerHTML =
        '<input type="text" class="text-box ev-name" data-idx="' + idx + '" value="' + escapeHtml(cat.name) + '" />' +
        '<input type="color" class="color-input ev-color" data-idx="' + idx + '" value="' + cat.color + '" title="시간 일정 색상" />' +
        '<input type="color" class="color-input ev-allday-color" data-idx="' + idx + '" value="' + (cat.allDayColor || cat.color) + '" title="종일 일정 색상" />';
      evWrap.appendChild(row);
    });

    // Task categories (5개)
    const tkWrap = $('settingsTaskCats');
    tkWrap.innerHTML = '';
    state.settings.taskCategories.forEach((cat, idx) => {
      const row = document.createElement('div');
      row.className = 'settings-tk-row';
      row.innerHTML =
        '<span class="m-tk-dot"></span>' +
        '<input type="text" class="text-box tk-name" data-idx="' + idx + '" value="' + escapeHtml(cat.name) + '" />';
      tkWrap.appendChild(row);
    });

    // Telegram
    $('inputTgToken').value = state.telegram.botTokenMasked || '';
    $('inputTgChatId').value = state.telegram.chatId || '';
    $('inputTgTrigger').checked = !!state.telegram.triggerActive;
    $('tgTriggerStatus').textContent = state.telegram.triggerActive
      ? '활성화됨 (1분마다 알림 체크 중)'
      : '비활성화됨';

    // PWA Google Sheets API
    const pwaGroup = $('pwaServerSettingsGroup');
    if (pwaGroup) {
      if (IS_GAS) {
        pwaGroup.style.display = 'none';
      } else {
        const api = getApiConfig();
        $('inputGasApiUrl').value = api.url;
        $('inputGasApiSecret').value = api.secret;
        $('gasApiStatus').textContent = api.url
          ? '연결됨 · 앱 실행 시 캐시로 즉시 열리고 백그라운드에서 동기화됩니다.'
          : '아직 연동되지 않음 (현재 데모 데이터 표시 중)';
      }
    }
  }

  function closeSettingsModal() {
    $('settingsModalBackdrop').classList.add('hidden');
  }

  function handleSaveSettings() {
    const newEvCats = state.settings.eventCategories.map((cat, idx) => ({
      id: cat.id,
      name: document.querySelector('.ev-name[data-idx="' + idx + '"]').value.trim() || cat.name,
      color: document.querySelector('.ev-color[data-idx="' + idx + '"]').value,
      allDayColor: document.querySelector('.ev-allday-color[data-idx="' + idx + '"]').value
    }));

    const newTkCats = state.settings.taskCategories.map((cat, idx) => ({
      id: cat.id,
      name: document.querySelector('.tk-name[data-idx="' + idx + '"]').value.trim() || cat.name
    }));

    const updated = Object.assign({}, state.settings, {
      eventCategories: newEvCats,
      taskCategories: newTkCats
    });

    state.settings = updated;
    closeSettingsModal();
    renderAll();

    callServer('saveSettings', [updated])
      .then(() => showToast('설정이 저장되었습니다.'))
      .catch(err => showToast('설정 저장 실패: ' + err.message, 3500));
  }

  /* ==================== Scroll & Navigation ==================== */
  function scrollTimelineToStart() {
    const applyScroll = () => {
      const scroller = $('timelineScroll');
      if (!scroller) return;
      const baseHour = state.showEarlyHours ? 0 : 6;
      const now = new Date();
      const nowHours = now.getHours() + now.getMinutes() / 60;
      const nowPx = Math.max(0, (nowHours - baseHour) * HOUR_HEIGHT);
      const viewportH = scroller.clientHeight || 500;
      const desiredTop = Math.max(0, nowPx - viewportH * 0.32);
      const maxScroll = Math.max(0, scroller.scrollHeight - viewportH);
      scroller.scrollTop = Math.min(desiredTop, maxScroll);
    };
    applyScroll();
    requestAnimationFrame(applyScroll);
  }

  /* ==================== Event Bindings ==================== */
  function bindEvents() {
    new ResizeObserver(syncTimelineWidth).observe($('timelineScroll'));
    // Top bar
    $('btnMenu').addEventListener('click', openDrawer);
    $('btnCloseDrawer').addEventListener('click', closeDrawer);
    $('drawerBackdrop').addEventListener('click', closeDrawer);

    $('btnToggleView').addEventListener('click', () => {
      if (timelineDays()) {
        const d = parseDateStr(state.selectedDate);
        state.monthlyYear = d.getFullYear();
        state.monthlyMonth = d.getMonth();
        state.view = 'monthly';
      } else {
        state.view = 'daily';
      }
      renderAll();
      if (timelineDays()) scrollTimelineToStart();
    });

    $('btnHeaderDate').addEventListener('click', () => {
      if (timelineDays() || state.view === 'monthly') {
        $('inputJumpDate').value = timelineDays()
          ? state.selectedDate
          : (state.monthlyYear + '-' + pad2(state.monthlyMonth + 1) + '-01');
        $('jumpDateBackdrop').classList.remove('hidden');
      }
    });

    $('btnJumpCancel').addEventListener('click', () => $('jumpDateBackdrop').classList.add('hidden'));
    $('jumpDateBackdrop').addEventListener('click', (e) => {
      if (e.target === $('jumpDateBackdrop')) $('jumpDateBackdrop').classList.add('hidden');
    });
    $('btnJumpToday').addEventListener('click', () => {
      $('jumpDateBackdrop').classList.add('hidden');
      $('btnToday').click();
    });
    $('btnJumpGo').addEventListener('click', () => {
      const val = $('inputJumpDate').value;
      if (!val) return;
      $('jumpDateBackdrop').classList.add('hidden');
      const d = parseDateStr(val);
      state.selectedDate = val;
      state.monthlyYear = d.getFullYear();
      state.monthlyMonth = d.getMonth();
      monthlyScrollState.focusToday = false;
      renderAll();
      if (timelineDays()) scrollTimelineToStart();
    });

    $('btnToday').addEventListener('click', () => {
      const now = new Date();
      state.selectedDate = toDateStr(now);
      state.monthlyYear = now.getFullYear();
      state.monthlyMonth = now.getMonth();
      monthlyScrollState.focusToday = true;
      renderAll();
      if (timelineDays()) scrollTimelineToStart();
    });

    // Monthly density buttons (0개 / 3개 / 모두)
    document.querySelectorAll('.density-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.monthlyMode = btn.dataset.mode;
        renderAll();
      });
    });

    // Daily navigation
    $('btnPrevDay').addEventListener('click', () => {
      state.selectedDate = addDays(state.selectedDate, -timelineDays());
      renderAll();
    });
    $('btnNextDay').addEventListener('click', () => {
      state.selectedDate = addDays(state.selectedDate, timelineDays());
      renderAll();
    });

    // Daily 전체 영역 가로 스와이프로 이전/다음 날짜 이동
    let swipeX = null;
    let swipeY = null;
    $('dailyView').addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || state.isInteractingWithItem) return;
      swipeX = e.touches[0].clientX;
      swipeY = e.touches[0].clientY;
    }, { passive: true });
    $('dailyView').addEventListener('touchend', (e) => {
      if (swipeX === null || state.isInteractingWithItem) { swipeX = null; return; }
      const dx = e.changedTouches[0].clientX - swipeX;
      const dy = e.changedTouches[0].clientY - swipeY;
      swipeX = null;
      swipeY = null;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        state.selectedDate = addDays(state.selectedDate, dx > 0 ? -1 : 1);
        renderAll();
      }
    });

    // 다크 모드 토글
    const chkDark = $('chkDarkMode');
    chkDark.checked = !!state.darkMode;
    document.body.classList.toggle('dark', !!state.darkMode);
    chkDark.addEventListener('change', () => {
      state.darkMode = chkDark.checked;
      document.body.classList.toggle('dark', state.darkMode);
      localStorage.setItem('my_cal_dark_mode', String(state.darkMode));
    });

    // 새벽 시간(0~6시) 표시 토글
    const chkEarly = $('chkShowEarlyHours');
    chkEarly.checked = !!state.showEarlyHours;
    chkEarly.addEventListener('change', () => {
      state.showEarlyHours = chkEarly.checked;
      localStorage.setItem('my_cal_show_early_hours', String(state.showEarlyHours));
      if (timelineDays()) {
        renderDailyView();
        scrollTimelineToStart();
      }
    });

    // (월간 이동은 연속 세로 스크롤 및 상단 날짜 선택 팝업으로 지원)

    // FAB Add (현재 뷰에 맞춰 동작)
    $('btnFabAdd').addEventListener('click', () => {
      if (state.view === 'yearly') {
        openYearlyPlanModal({ startDate: state.yearlyYear + '-' + pad2(new Date().getMonth() + 1) + '-01' });
      } else if (state.view === 'cycle') {
        openCycleModal({ startDate: toDateStr(new Date()) });
      } else {
        openNewItemModal({ date: state.selectedDate });
      }
    });

    // 캐시에 남은 HTML도 현재 시간표의 일수와 화면 키를 사용한다.
    document.querySelectorAll('.view-tab, .drawer-item[data-action^="view-"]').forEach(btn => {
      if (!/^\d+일$/.test(btn.textContent.trim())) return;
      if (btn.hasAttribute('data-view')) btn.dataset.view = 'three';
      else btn.dataset.action = 'view-three';
      btn.textContent = timelineViews.three + '일';
    });

    // View Tab Bar
    document.querySelectorAll('.view-tab').forEach(tab => {
      tab.addEventListener('click', () => switchView(tab.dataset.view));
    });

    // Drawer actions
    document.querySelectorAll('.drawer-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.action;
        if (act.startsWith('view-')) {
          closeDrawer();
          switchView(act.slice(5));
        } else if (act === 'open-settings') {
          openSettingsModal();
        } else if (act === 'refresh-data') {
          closeDrawer();
          loadData();
        }
      });
    });

    // Yearly View & Modal events
    $('btnPrevYear').addEventListener('click', () => {
      state.yearlyYear--;
      renderAll();
    });
    $('btnNextYear').addEventListener('click', () => {
      state.yearlyYear++;
      renderAll();
    });
    $('btnToggleYearlyPlans').addEventListener('click', () => {
      state.showYearlyPlans = !state.showYearlyPlans;
      $('btnToggleYearlyPlans').classList.toggle('active', state.showYearlyPlans);
      renderYearlyView();
    });
    $('btnToggleCycleOverlay').addEventListener('click', () => {
      state.showCycleOverlay = !state.showCycleOverlay;
      $('btnToggleCycleOverlay').classList.toggle('active', state.showCycleOverlay);
      renderYearlyView();
    });
    $('btnAddYearlyPlan').addEventListener('click', () => {
      openYearlyPlanModal({ startDate: state.yearlyYear + '-' + pad2(new Date().getMonth() + 1) + '-01' });
    });
    $('btnCloseYearlyModal').addEventListener('click', closeYearlyPlanModal);
    $('yearlyModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('yearlyModalBackdrop')) closeYearlyPlanModal();
    });
    $('btnSaveYearlyPlan').addEventListener('click', handleSaveYearlyPlan);
    $('btnDeleteYearlyPlan').addEventListener('click', handleDeleteYearlyPlan);

    // Cycle View & Modal events
    $('btnAddCycle').addEventListener('click', () => openCycleModal({ startDate: toDateStr(new Date()) }));
    $('btnCloseCycleModal').addEventListener('click', closeCycleModal);
    $('cycleModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('cycleModalBackdrop')) closeCycleModal();
    });
    $('btnSaveCycle').addEventListener('click', handleSaveCycle);
    $('btnDeleteCycle').addEventListener('click', handleDeleteCycle);
    $('btnClearCycleEnd').addEventListener('click', () => {
      $('inputCycleEnd').value = '';
    });

    // Item Modal events
    $('btnCloseItemModal').addEventListener('click', closeItemModal);
    $('itemModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('itemModalBackdrop')) closeItemModal();
    });
    $('btnSaveItem').addEventListener('click', handleSaveItem);
    $('btnDeleteItem').addEventListener('click', handleDeleteItem);

    function syncDraftFromModalInputs() {
      const it = state.editingItem;
      if (!it) return;
      it.title = $('inputTitle').value;
      it.memo = $('inputMemo').value;
      it.isAllDay = $('inputAllDay').checked;
      it.date = $('inputDate').value || it.date;
      if (it.type !== 'task') it.endDate = $('inputEndDate').value || it.endDate;
      const sRes = readTimeGroup('startTimeGroup', false);
      if (sRes.valid) it.startTime = sRes.value;
      const eRes = readTimeGroup('endTimeGroup', false);
      if (eRes.valid) it.endTime = eRes.value;
      it.notifyEnabled = $('inputNotifyEnabled').checked;
      const nRes = readTimeGroup('notifyTimeGroup', false);
      if (nRes.valid) it.notifyTime = nRes.value;
    }

    document.querySelectorAll('#typeSegment .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!state.editingItem) return;
        syncDraftFromModalInputs();
        state.editingItem.type = btn.dataset.type;
        syncItemModalUI();
      });
    });

    $('modalTaskCheck').addEventListener('click', () => {
      if (!state.editingItem) return;
      syncDraftFromModalInputs();
      state.editingItem.completed = !state.editingItem.completed;
      state.editingItem.completedAt = state.editingItem.completed ? new Date().toISOString() : '';
      syncItemModalUI();
    });

    $('inputAllDay').addEventListener('change', () => {
      if (!state.editingItem) return;
      syncDraftFromModalInputs();
      state.editingItem.isAllDay = $('inputAllDay').checked;
      syncItemModalUI();
    });

    $('inputCategory').addEventListener('change', updateCategoryColorIndicator);
    $('inputDate').addEventListener('change', () => {
      const newDate = $('inputDate').value;
      const prevDate = $('inputDate').dataset.prevDate || '';
      const curEnd = $('inputEndDate').value;
      if (!curEnd || curEnd === prevDate || curEnd < newDate) {
        $('inputEndDate').value = newDate;
      }
      $('inputDate').dataset.prevDate = newDate;
    });
    const markNotifyManual = () => {
      notifyTimeManuallyEdited = true;
    };
    const syncNotifyWithStartTime = () => {
      const startRes = readTimeGroup('startTimeGroup', false);
      updateDurationBadge();
      if (startRes.valid && !notifyTimeManuallyEdited) {
        setTimeGroupValue('notifyTimeGroup', shiftTimeMins(startRes.value, -10));
      }
    };
    bindTimeGroup('notifyTimeGroup', markNotifyManual);
    bindTimeGroup('startTimeGroup', syncNotifyWithStartTime);
    bindTimeGroup('endTimeGroup', updateDurationBadge);

    // Recurrence Scope modal buttons
    $('btnScopeThis').addEventListener('click', () => closeRecurrenceScope('this'));
    $('btnScopeFollowing').addEventListener('click', () => closeRecurrenceScope('following'));
    $('btnScopeAll').addEventListener('click', () => closeRecurrenceScope('all'));
    $('btnScopeCancel').addEventListener('click', () => closeRecurrenceScope(null));
    $('recScopeModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('recScopeModalBackdrop')) closeRecurrenceScope(null);
    });

    // Recurrence quick select & Custom Recurrence modal
    $('inputRecurrenceQuick').addEventListener('change', () => {
      if (!state.editingItem) return;
      const val = $('inputRecurrenceQuick').value;
      const baseDate = parseDateStr($('inputDate').value || state.editingItem.date || state.selectedDate);
      if (val === 'none') {
        state.editingItem.recurrence = null;
        syncRecurrenceUI();
      } else if (val === 'custom') {
        openRecurrenceModal();
      } else {
        state.editingItem.recurrence = {
          freq: val,
          interval: 1,
          weekdays: val === 'weekly' ? [baseDate.getDay()] : [],
          endType: 'never',
          endDate: '',
          count: 0
        };
        syncRecurrenceUI();
      }
    });

    $('btnEditRecurrence').addEventListener('click', openRecurrenceModal);
    $('btnOpenCustomRec').addEventListener('click', openRecurrenceModal);
    $('btnRecCancel').addEventListener('click', closeRecurrenceModal);
    $('btnRecDone').addEventListener('click', applyRecurrenceModal);
    $('recModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('recModalBackdrop')) closeRecurrenceModal();
    });
    $('recFreq').addEventListener('change', updateRecModalFieldStates);
    document.querySelectorAll('input[name="recEndType"]').forEach(r => {
      r.addEventListener('change', updateRecModalFieldStates);
    });
    document.querySelectorAll('#recWeekdays .rec-day-chip').forEach(btn => {
      btn.addEventListener('click', () => btn.classList.toggle('selected'));
    });

    // Settings Modal events
    $('btnCloseSettings').addEventListener('click', closeSettingsModal);
    $('settingsModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('settingsModalBackdrop')) closeSettingsModal();
    });
    $('btnSaveSettings').addEventListener('click', handleSaveSettings);

    $('btnSaveTg').addEventListener('click', () => {
      const token = $('inputTgToken').value.trim();
      const chatId = $('inputTgChatId').value.trim();
      showToast('텔레그램 설정 저장 중...');
      callServer('saveTelegramConfig', [token, chatId])
        .then(res => {
          state.telegram = res;
          $('inputTgToken').value = res.botTokenMasked || '';
          showToast('텔레그램 정보가 저장되었습니다.');
        })
        .catch(err => showToast('오류: ' + err.message, 3500));
    });

    $('btnTestTg').addEventListener('click', () => {
      showToast('테스트 알림 전송 중...');
      callServer('sendTestTelegramNotification', [])
        .then(() => showToast('텔레그램 테스트 알림을 보냈습니다!'))
        .catch(err => showToast('전송 실패: ' + err.message, 4000));
    });

    $('inputTgTrigger').addEventListener('change', () => {
      const enable = $('inputTgTrigger').checked;
      callServer('toggleNotificationTrigger', [enable])
        .then(res => {
          state.telegram.triggerActive = res.triggerActive;
          $('tgTriggerStatus').textContent = res.triggerActive
            ? '활성화됨 (1분마다 알림 체크 중)'
            : '비활성화됨';
          showToast(res.triggerActive ? '자동 알림이 켜졌습니다.' : '자동 알림이 꺼졌습니다.');
        })
        .catch(err => {
          $('inputTgTrigger').checked = !enable;
          showToast('트리거 설정 실패: ' + err.message, 3500);
        });
    });

    const btnSaveGasApi = $('btnSaveGasApi');
    if (btnSaveGasApi) {
      btnSaveGasApi.addEventListener('click', () => {
        const url = $('inputGasApiUrl').value.trim();
        const secret = $('inputGasApiSecret').value.trim();
        if (url && !url.startsWith('https://')) {
          showToast('https:// 로 시작하는 GAS 웹앱 주소를 입력해 주세요.', 3000);
          return;
        }
        if (writes.length) return showToast('일정 저장 후 연동 설정을 변경해주세요.');
        lastSyncAt = 0;
        saveApiConfig(url, secret);
        localStorage.removeItem(GAS_CACHE_KEY);
        $('gasApiStatus').textContent = url
          ? '동기화 테스트 중...'
          : '연동이 해제되었습니다 (데모 모드).';
        showToast(url ? '구글 시트와 동기화 중...' : '연동이 해제되었습니다.');
        loadData(true);
      });
    }
  }

  /* ==================== CYCLE ANALYTICS & VIEW ==================== */
  function diffDaysBetween(aStr, bStr) {
    const a = parseDateStr(aStr);
    const b = parseDateStr(bStr);
    return Math.round((b - a) / 86400000);
  }

  function computeCycleStats() {
    const sorted = state.cycles
      .filter(c => c.startDate)
      .slice()
      .sort((a, b) => a.startDate.localeCompare(b.startDate));

    const intervals = [];
    const durations = [];

    for (let i = 0; i < sorted.length; i++) {
      const rec = sorted[i];
      if (i > 0) {
        const gap = diffDaysBetween(sorted[i - 1].startDate, rec.startDate);
        if (gap >= 15 && gap <= 60) intervals.push(gap);
      }
      if (rec.endDate && rec.endDate >= rec.startDate) {
        const dur = diffDaysBetween(rec.startDate, rec.endDate) + 1;
        if (dur >= 1 && dur <= 15) durations.push(dur);
      }
    }

    const avgCycle = intervals.length
      ? intervals.reduce((s, v) => s + v, 0) / intervals.length
      : 29.5;
    const avgDuration = durations.length
      ? durations.reduce((s, v) => s + v, 0) / durations.length
      : 6;

    const latest = sorted.length ? sorted[sorted.length - 1] : null;
    const todayStr = toDateStr(new Date());
    const cycleDaysRounded = Math.round(avgCycle);
    const durDaysRounded = Math.round(avgDuration);

    let nextPredictedStart = '';
    let daysUntilNext = null;
    let ongoingRecord = null;
    let ongoingDayNum = 0;

    if (latest) {
      nextPredictedStart = addDays(latest.startDate, cycleDaysRounded);
      daysUntilNext = diffDaysBetween(todayStr, nextPredictedStart);

      if (!latest.endDate) {
        const elapsed = diffDaysBetween(latest.startDate, todayStr) + 1;
        if (elapsed >= 1 && elapsed <= 14) {
          ongoingRecord = latest;
          ongoingDayNum = elapsed;
        }
      }
    }

    // 실제 주기 날짜 Set & 향후 6회 예상 주기 날짜 Set (연간 일정표 오버레이용)
    const actualDates = new Set();
    const predictedDates = new Set();

    sorted.forEach(rec => {
      const endStr = rec.endDate || (rec === ongoingRecord ? todayStr : rec.startDate);
      let cur = rec.startDate;
      let guard = 0;
      while (cur <= endStr && guard < 15) {
        actualDates.add(cur);
        cur = addDays(cur, 1);
        guard++;
      }
    });

    if (nextPredictedStart) {
      for (let k = 0; k < 6; k++) {
        const pStart = addDays(nextPredictedStart, k * cycleDaysRounded);
        for (let d = 0; d < durDaysRounded; d++) {
          predictedDates.add(addDays(pStart, d));
        }
      }
    }

    return {
      sorted,
      intervals,
      avgCycle,
      avgDuration,
      cycleDaysRounded,
      durDaysRounded,
      latest,
      nextPredictedStart,
      daysUntilNext,
      ongoingRecord,
      ongoingDayNum,
      actualDates,
      predictedDates
    };
  }

  function renderCycleView() {
    const stats = computeCycleStats();
    const summaryEl = $('cycleSummaryCard');

    $('statAvgCycle').textContent = stats.intervals.length ? stats.avgCycle.toFixed(1) + '일' : '-';
    $('statAvgDuration').textContent = stats.sorted.some(c => c.endDate) ? stats.avgDuration.toFixed(1) + '일' : '-';

    if (!stats.latest) {
      summaryEl.innerHTML = '<div class="cyc-hero-label">아직 기록된 주기가 없습니다. 아래 버튼으로 첫 기록을 추가해보세요.</div>';
    } else {
      const nextD = parseDateStr(stats.nextPredictedStart);
      const nextFormatted = nextD.getFullYear() + '년 ' + (nextD.getMonth() + 1) + '월 ' + nextD.getDate() + '일 (' + WEEKDAYS_SHORT[nextD.getDay()] + ')';
      let ddayText = '';
      let subText = '';
      if (stats.daysUntilNext > 0) {
        ddayText = 'D-' + stats.daysUntilNext;
        subText = '다음 예정일까지 ' + stats.daysUntilNext + '일 남았습니다. (평균 ' + stats.cycleDaysRounded + '일 주기 기준)';
      } else if (stats.daysUntilNext === 0) {
        ddayText = 'D-Day';
        subText = '오늘이 다음 예정일입니다.';
      } else {
        ddayText = 'D+' + Math.abs(stats.daysUntilNext);
        subText = '예정일이 ' + Math.abs(stats.daysUntilNext) + '일 지났습니다.';
      }

      let html =
        '<div class="cyc-hero-top">' +
          '<span class="cyc-hero-label">다음 예정일</span>' +
          '<span class="cyc-dday-pill">' + ddayText + '</span>' +
        '</div>' +
        '<div class="cyc-hero-date">' + nextFormatted + '</div>' +
        '<div class="cyc-hero-sub">' + subText + '</div>';

      if (stats.ongoingRecord) {
        html +=
          '<div class="cyc-ongoing-bar">' +
            '<div class="cyc-ongoing-info">' +
              '<span>현재 진행 중 · <b>' + stats.ongoingDayNum + '일째</b></span>' +
              '<span class="cyc-ongoing-sub">' + stats.ongoingRecord.startDate + ' 시작</span>' +
            '</div>' +
            '<button type="button" id="btnQuickEndCycle" class="cyc-end-quick-btn">오늘 종료 기록</button>' +
          '</div>';
      }
      summaryEl.innerHTML = html;

      const quickBtn = $('btnQuickEndCycle');
      if (quickBtn && stats.ongoingRecord) {
        quickBtn.addEventListener('click', () => {
          const updated = Object.assign({}, stats.ongoingRecord, { endDate: toDateStr(new Date()) });
          saveCycleAndRefresh(updated);
        });
      }
    }

    // 기록 내역 (최신순)
    const listEl = $('cycleHistoryList');
    listEl.innerHTML = '';
    const rev = stats.sorted.slice().reverse();

    rev.forEach((rec, idx) => {
      const origIdx = stats.sorted.length - 1 - idx;
      const gap = origIdx > 0 ? diffDaysBetween(stats.sorted[origIdx - 1].startDate, rec.startDate) : null;
      const dur = (rec.endDate && rec.endDate >= rec.startDate) ? (diffDaysBetween(rec.startDate, rec.endDate) + 1) : null;

      const card = document.createElement('div');
      const isOngoing = !rec.endDate;
      card.className = 'cycle-row-card' + (isOngoing ? ' is-ongoing' : '');
      card.addEventListener('click', () => openCycleModal(rec));

      const dateText = rec.startDate + ' ~ ' + (rec.endDate || '진행 중');
      let badges = '';
      if (dur !== null) {
        badges += '<span class="cycle-badge dur">' + dur + '일간</span>';
      } else {
        badges += '<span class="cycle-badge ongoing">진행 중</span>';
      }
      if (gap !== null) {
        badges += '<span class="cycle-badge">간격 ' + gap + '일</span>';
      }

      card.innerHTML =
        '<div class="cycle-row-main">' +
          '<span class="cycle-row-dates">' + dateText + '</span>' +
          '<div class="cycle-row-badges">' + badges + '</div>' +
        '</div>' +
        (rec.memo ? '<div class="cycle-row-memo">' + escapeHtml(rec.memo) + '</div>' : '');

      listEl.appendChild(card);
    });
  }

  function openCycleModal(rec = {}) {
    state.editingCycle = Object.assign({ id: '', startDate: toDateStr(new Date()), endDate: '', memo: '' }, rec);
    $('inputCycleStart').value = state.editingCycle.startDate || toDateStr(new Date());
    $('inputCycleEnd').value = state.editingCycle.endDate || '';
    $('inputCycleMemo').value = state.editingCycle.memo || '';
    $('btnDeleteCycle').classList.toggle('hidden', !state.editingCycle.id);
    $('cycleModalBackdrop').classList.remove('hidden');
  }

  function closeCycleModal() {
    $('cycleModalBackdrop').classList.add('hidden');
    state.editingCycle = null;
  }

  function saveCycleAndRefresh(payload) {
    showToast('주기 기록 저장 중...');
    callServer('saveCycleRecord', [payload])
      .then(saved => {
        const idx = state.cycles.findIndex(x => x.id === saved.id);
        if (idx >= 0) state.cycles[idx] = saved;
        else state.cycles.push(saved);
        renderAll();
        showToast('저장되었습니다.');
      })
      .catch(err => showToast('저장 실패: ' + err.message, 3500));
  }

  function handleSaveCycle() {
    if (!state.editingCycle) return;
    const sd = $('inputCycleStart').value;
    const ed = $('inputCycleEnd').value;
    if (!sd) {
      showToast('시작일을 입력해주세요.');
      return;
    }
    if (ed && ed < sd) {
      showToast('종료일은 시작일 이후여야 합니다.');
      return;
    }
    const payload = {
      id: state.editingCycle.id || '',
      startDate: sd,
      endDate: ed || '',
      memo: $('inputCycleMemo').value.trim()
    };
    closeCycleModal();
    saveCycleAndRefresh(payload);
  }

  function handleDeleteCycle() {
    if (!state.editingCycle || !state.editingCycle.id) return;
    if (!confirm('이 주기 기록을 삭제할까요?')) return;
    const targetId = state.editingCycle.id;
    closeCycleModal();
    state.cycles = state.cycles.filter(x => x.id !== targetId);
    renderAll();
    callServer('deleteCycleRecord', [targetId])
      .then(() => showToast('삭제되었습니다.'))
      .catch(err => showToast('삭제 실패: ' + err.message, 3500));
  }

  /* ==================== YEARLY VIEW (연간 일정표) ==================== */
  function renderYearlyView() {
    const year = state.yearlyYear;
    $('yearlyTitle').textContent = year;
    $('btnToggleYearlyPlans').classList.toggle('active', state.showYearlyPlans);
    $('btnToggleCycleOverlay').classList.toggle('active', state.showCycleOverlay);

    const grid = $('yearlyGrid');
    grid.innerHTML = '';

    const today = new Date();
    const todayStr = toDateStr(today);
    const cycleStats = state.showCycleOverlay ? computeCycleStats() : null;

    // 날짜별 연간 계획 색상 맵 (해당 연도)
    const yearPrefix = String(year) + '-';

    for (let m = 0; m < 12; m++) {
      const card = document.createElement('div');
      const isCurrentMonth = (today.getFullYear() === year && today.getMonth() === m);
      card.className = 'y-month-card' + (isCurrentMonth ? ' is-current' : '');

      const head = document.createElement('div');
      head.className = 'y-month-head';
      head.innerHTML =
        '<span class="y-month-name">' + (m + 1) + '월</span>' +
        (isCurrentMonth ? '<span class="y-now-badge">now</span>' : '');
      card.appendChild(head);

      const wkHead = document.createElement('div');
      wkHead.className = 'y-week-head';
      wkHead.innerHTML = '<span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span class="sat">토</span><span class="sun">일</span>';
      card.appendChild(wkHead);

      // 이 월에 걸치는 연간 계획 필터링
      const monthStartStr = year + '-' + pad2(m + 1) + '-01';
      const lastDayNum = new Date(year, m + 1, 0).getDate();
      const monthEndStr = year + '-' + pad2(m + 1) + '-' + pad2(lastDayNum);

      const monthPlans = state.showYearlyPlans
        ? state.yearlyPlans
            .filter(p => p.startDate <= monthEndStr && (p.endDate || p.startDate) >= monthStartStr)
            .sort((a, b) => a.startDate.localeCompare(b.startDate))
        : [];

      const daysGrid = document.createElement('div');
      daysGrid.className = 'y-days-grid';

      const firstDow = (new Date(year, m, 1).getDay() + 6) % 7; // 월요일=0
      for (let e = 0; e < firstDow; e++) {
        const empty = document.createElement('div');
        empty.className = 'y-day empty';
        daysGrid.appendChild(empty);
      }

      for (let day = 1; day <= lastDayNum; day++) {
        const dStr = year + '-' + pad2(m + 1) + '-' + pad2(day);
        const dow = new Date(year, m, day).getDay();
        const cell = document.createElement('div');
        cell.className = 'y-day' + (dow === 6 ? ' sat' : dow === 0 ? ' sun' : '') + (dStr === todayStr ? ' is-today' : '');
        const numEl = document.createElement('span');
        numEl.className = 'y-day-num';
        numEl.textContent = day;
        cell.appendChild(numEl);

        // 연간 계획 배경 강조 (여러 날이면 연속 캡슐, 하루면 원형)
        const matchedPlan = monthPlans.find(p => dStr >= p.startDate && dStr <= (p.endDate || p.startDate));
        if (matchedPlan) {
          const pEnd = matchedPlan.endDate || matchedPlan.startDate;
          const prevStr = addDays(dStr, -1);
          const nextStr = addDays(dStr, 1);
          const isMon = dow === 1;
          const isSun = dow === 0;
          const hasPrev = !isMon && day > 1 && prevStr >= matchedPlan.startDate && prevStr <= pEnd;
          const hasNext = !isSun && day < lastDayNum && nextStr >= matchedPlan.startDate && nextStr <= pEnd;

          cell.classList.add('has-plan');
          cell.style.setProperty('--plan-bg', matchedPlan.color || '#EBF1E7');
          if (!hasPrev && !hasNext) {
            cell.classList.add('plan-single');
          } else {
            if (!hasPrev) cell.classList.add('plan-start');
            if (!hasNext) cell.classList.add('plan-end');
          }
        }

        // 주기 표시 오버레이 (실제: 연속 실선 / 예정: 연속 점선, 색상 #F8E5E5)
        if (cycleStats) {
          const prevStr = addDays(dStr, -1);
          const nextStr = addDays(dStr, 1);
          const isMon = dow === 1;
          const isSun = dow === 0;
          if (cycleStats.actualDates.has(dStr)) {
            cell.classList.add('cyc-actual');
            if (!cycleStats.actualDates.has(prevStr) || isMon || day === 1) cell.classList.add('cyc-start');
            if (!cycleStats.actualDates.has(nextStr) || isSun || day === lastDayNum) cell.classList.add('cyc-end');
          } else if (cycleStats.predictedDates.has(dStr)) {
            cell.classList.add('cyc-predicted');
            if (!cycleStats.predictedDates.has(prevStr) || isMon || day === 1) cell.classList.add('cyc-start');
            if (!cycleStats.predictedDates.has(nextStr) || isSun || day === lastDayNum) cell.classList.add('cyc-end');
          }
        }

        cell.addEventListener('click', () => {
          if (matchedPlan) openYearlyPlanModal(matchedPlan);
          else openYearlyPlanModal({ startDate: dStr, endDate: dStr });
        });

        daysGrid.appendChild(cell);
      }
      card.appendChild(daysGrid);

      // 하단 연간 계획 목록 (이미지 yearly.jpg의 '24-26 추석 연휴' 스타일)
      if (monthPlans.length > 0) {
        const listEl = document.createElement('div');
        listEl.className = 'y-plans-list';
        monthPlans.forEach(p => {
          const sDay = p.startDate < monthStartStr ? 1 : parseInt(p.startDate.slice(8, 10), 10);
          const eDate = p.endDate || p.startDate;
          const eDay = eDate > monthEndStr ? lastDayNum : parseInt(eDate.slice(8, 10), 10);
          const rangeLabel = sDay === eDay ? String(sDay) : (sDay + '-' + eDay);

          const pill = document.createElement('div');
          pill.className = 'y-plan-pill';
          pill.style.background = p.color || '#EBF1E7';
          pill.innerHTML =
            '<span class="y-plan-date">' + rangeLabel + '</span>' +
            '<span>' + escapeHtml(p.title) + '</span>';
          pill.addEventListener('click', () => openYearlyPlanModal(p));
          listEl.appendChild(pill);
        });
        card.appendChild(listEl);
      }

      grid.appendChild(card);
    }
  }

  function openYearlyPlanModal(plan = {}) {
    state.editingYearlyPlan = Object.assign({
      id: '',
      title: '',
      startDate: state.selectedDate,
      endDate: plan.startDate || state.selectedDate,
      color: '#EBF1E7',
      memo: ''
    }, plan);

    $('inputYearlyTitle').value = state.editingYearlyPlan.title || '';
    $('inputYearlyStart').value = state.editingYearlyPlan.startDate || state.selectedDate;
    $('inputYearlyEnd').value = state.editingYearlyPlan.endDate || state.editingYearlyPlan.startDate || state.selectedDate;
    $('inputYearlyMemo').value = state.editingYearlyPlan.memo || '';
    $('yearlyColorDot').style.background = state.editingYearlyPlan.color || '#EBF1E7';
    $('btnDeleteYearlyPlan').classList.toggle('hidden', !state.editingYearlyPlan.id);

    const swatchWrap = $('yearlyColorSwatches');
    swatchWrap.innerHTML = '';
    YEARLY_SWATCHES.forEach(hex => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-btn' + (hex.toLowerCase() === (state.editingYearlyPlan.color || '').toLowerCase() ? ' selected' : '');
      btn.style.background = hex;
      btn.addEventListener('click', () => {
        state.editingYearlyPlan.color = hex;
        $('yearlyColorDot').style.background = hex;
        swatchWrap.querySelectorAll('.swatch-btn').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
      });
      swatchWrap.appendChild(btn);
    });

    $('yearlyModalBackdrop').classList.remove('hidden');
    if (!state.editingYearlyPlan.id) {
      setTimeout(() => $('inputYearlyTitle').focus(), 80);
    }
  }

  function closeYearlyPlanModal() {
    $('yearlyModalBackdrop').classList.add('hidden');
    state.editingYearlyPlan = null;
  }

  function handleSaveYearlyPlan() {
    if (!state.editingYearlyPlan) return;
    const title = $('inputYearlyTitle').value.trim();
    const sd = $('inputYearlyStart').value;
    let ed = $('inputYearlyEnd').value || sd;
    if (!title) {
      showToast('계획 제목을 입력해주세요.');
      $('inputYearlyTitle').focus();
      return;
    }
    if (!sd) {
      showToast('시작 날짜를 입력해주세요.');
      return;
    }
    if (ed < sd) ed = sd;

    const payload = {
      id: state.editingYearlyPlan.id || '',
      title: title,
      startDate: sd,
      endDate: ed,
      color: state.editingYearlyPlan.color || '#EBF1E7',
      memo: $('inputYearlyMemo').value.trim()
    };
    closeYearlyPlanModal();
    showToast('연간 계획 저장 중...');

    callServer('saveYearlyPlan', [payload])
      .then(saved => {
        const idx = state.yearlyPlans.findIndex(x => x.id === saved.id);
        if (idx >= 0) state.yearlyPlans[idx] = saved;
        else state.yearlyPlans.push(saved);
        renderAll();
        showToast('저장되었습니다.');
      })
      .catch(err => showToast('저장 실패: ' + err.message, 3500));
  }

  function handleDeleteYearlyPlan() {
    if (!state.editingYearlyPlan || !state.editingYearlyPlan.id) return;
    if (!confirm('이 연간 계획을 삭제할까요?')) return;
    const targetId = state.editingYearlyPlan.id;
    closeYearlyPlanModal();
    state.yearlyPlans = state.yearlyPlans.filter(x => x.id !== targetId);
    renderAll();
    callServer('deleteYearlyPlan', [targetId])
      .then(() => showToast('삭제되었습니다.'))
      .catch(err => showToast('삭제 실패: ' + err.message, 3500));
  }

  /* ==================== Instant Cache, Dynamic Icon & Init ==================== */
  const GAS_CACHE_KEY = 'my_calendar_gas_cache_v1';
  let lastSyncAt = 0;

  function saveLocalCache() {
    if (!hasRemoteBackend()) return;
    try {
      localStorage.setItem(GAS_CACHE_KEY, JSON.stringify({
        items: confirmedItems || state.items,
        cycles: state.cycles,
        yearlyPlans: state.yearlyPlans,
        settings: state.settings,
        telegram: state.telegram
      }));
    } catch (e) {}
  }

  function hydrateFromCache() {
    if (!hasRemoteBackend()) return false;
    try {
      const raw = localStorage.getItem(GAS_CACHE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      state.items = data.items || [];
      state.cycles = data.cycles || [];
      state.yearlyPlans = data.yearlyPlans || [];
      if (data.settings) state.settings = Object.assign({}, state.settings, data.settings);
      if (data.telegram) state.telegram = data.telegram;
      renderAll();
      if (timelineDays()) scrollTimelineToStart();
      return true;
    } catch (e) {
      return false;
    }
  }

  function loadData(forceSpinner = false, silent = false) {
    if (writes.length) {
      refreshPending = true;
      return;
    }
    const version = ++loadVersion;
    loadingData = true;
    const hasCache = !forceSpinner && (!!lastSyncAt || (version === 1 && !silent && hydrateFromCache()));
    if (!hasCache && !silent) setLoading(true);
    else setLoading(false);

    callServer('getInitialData', [])
      .then(data => {
        if (version !== loadVersion) return;
        lastSyncAt = Date.now();
        state.items = data.items || [];
        state.cycles = data.cycles || [];
        state.yearlyPlans = data.yearlyPlans || [];
        if (data.settings) {
          state.settings = Object.assign({}, state.settings, data.settings);
        }
        if (data.telegram) {
          state.telegram = data.telegram;
        }
        renderAll();
        if (!hasCache && !silent && timelineDays()) scrollTimelineToStart();
        const statusEl = $('gasApiStatus');
        if (statusEl && getApiConfig().url) {
          statusEl.textContent = '연결됨 · 마지막 동기화: ' + new Date().toLocaleTimeString('ko-KR');
        }
      })
      .catch(err => {
        if (version !== loadVersion) return;
        if (!silent) showToast('불러오기 실패: ' + err.message, 4000);
        const statusEl = $('gasApiStatus');
        if (statusEl) statusEl.textContent = '연결 오류: ' + err.message;
      })
      .finally(() => {
        if (version !== loadVersion) return;
        loadingData = false;
        setLoading(false);
      });
  }

  // 브라우저 탭 파비콘을 오늘 요일(빨강) + 날짜(검정)로 동적 렌더링 + 지원 기기 앱 배지
  let lastIconDateStr = '';
  function updateDynamicFaviconAndBadge() {
    const now = new Date();
    const todayStr = toDateStr(now);
    if (todayStr === lastIconDateStr) return;
    lastIconDateStr = todayStr;

    const weekdaysEn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const wdText = weekdaysEn[now.getDay()];
    const dayNum = now.getDate();

    try {
      const canvas = document.createElement('canvas');
      canvas.width = 192;
      canvas.height = 192;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        // 둥근 흰 배경
        const r = 42;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(r, 0);
        ctx.arcTo(192, 0, 192, 192, r);
        ctx.arcTo(192, 192, 0, 192, r);
        ctx.arcTo(0, 192, 0, 0, r);
        ctx.arcTo(0, 0, 192, 0, r);
        ctx.closePath();
        ctx.fill();

        // 요일 (빨강)
        ctx.fillStyle = '#ff3b30';
        ctx.font = '700 44px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(wdText, 96, 52);

        // 일자 (검정)
        ctx.fillStyle = '#1c1c1e';
        ctx.font = '600 104px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.fillText(String(dayNum), 96, 128);

        const link = $('dynamicFavicon');
        if (link) link.href = canvas.toDataURL('image/png');
      }
    } catch (e) {}

    try {
      if ('setAppBadge' in navigator) {
        navigator.setAppBadge(dayNum).catch(() => {});
      }
    } catch (e) {}
  }

  function registerServiceWorker() {
    if (!IS_GAS && 'serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }
  }

  // 현재 시각 표시선(.now-line) 위치만 가볍게 갱신
  function updateNowLine(targetLayer) {
    if (!timelineDays()) return;
    if (!targetLayer) {
      document.querySelectorAll('#timelineGrid .timeline-items-layer').forEach(layer => updateNowLine(layer));
      return;
    }
    const layer = targetLayer;

    const now = new Date();
    const startMins = (state.showEarlyHours ? 0 : 6) * 60;
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const shouldShow = layer.parentElement.dataset.date === toDateStr(now) && nowMins >= startMins;

    let nowLine = layer.querySelector('.now-line');
    if (shouldShow) {
      if (!nowLine) {
        nowLine = document.createElement('div');
        nowLine.className = 'now-line';
        layer.appendChild(nowLine);
      }
      nowLine.style.top = (((nowMins - startMins) / 60) * HOUR_HEIGHT) + 'px';
    } else if (nowLine) {
      nowLine.remove();
    }
  }

  let nowLineTimer = null;
  function startNowLineTimer() {
    if (nowLineTimer) return;
    nowLineTimer = setInterval(() => {
      if (!document.hidden) {
        updateNowLine();
        updateDynamicFaviconAndBadge();
      }
    }, 60000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        updateNowLine();
        updateDynamicFaviconAndBadge();
        // 앱으로 다시 돌아왔을 때 마지막 동기화로부터 30초 이상 지났으면 조용히 최신화
        if (hasRemoteBackend() && Date.now() - lastSyncAt > 30000) {
          loadData(false, true);
        }
      }
    });
    window.addEventListener('focus', () => updateNowLine());
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    startNowLineTimer();
    updateDynamicFaviconAndBadge();
    registerServiceWorker();
    loadData();
    if (!hasRemoteBackend()) {
      setTimeout(() => {
        showToast('메뉴 > 설정에서 GAS 웹앱 주소를 입력해 구글 시트와 연동하세요.', 4500);
      }, 600);
    }
  });
})();
