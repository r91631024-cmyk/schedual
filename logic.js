var Schedual = (function () {
  "use strict";

  var WEEKDAYS = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];

  function pad(number) {
    return String(number).padStart(2, "0");
  }

  function dateToISO(date) {
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  function todayISO(now) {
    return dateToISO(now || new Date());
  }

  function normalizeDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
    var parts = value.split("-");
    var year = Number(parts[0]);
    var month = Number(parts[1]);
    var day = Number(parts[2]);
    var date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return "";
    return value;
  }

  function weekdayLabel(iso) {
    var parts = iso.split("-");
    return WEEKDAYS[new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])).getDay()];
  }

  function formatLong(iso) {
    var parts = iso.split("-");
    return Number(parts[0]) + "年" + Number(parts[1]) + "月" + Number(parts[2]) + "日";
  }

  function monthKey(year, monthIndex) {
    return year + "-" + pad(monthIndex + 1);
  }

  function uid() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
    return "id-" + Date.now().toString(36) + "-" + Math.random().toString(16).slice(2, 10);
  }

  function asDone(value) {
    return value === true || value === 1 || value === "true";
  }

  function normalizeStamp(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return "";
    var time = Date.parse(value);
    if (isNaN(time)) return "";
    return new Date(time).toISOString();
  }

  function sanitize(raw, now) {
    if (!raw || typeof raw !== "object") return null;
    if (typeof raw.text !== "string") return null;
    var text = raw.text.trim().slice(0, 20000);
    if (!text) return null;
    var createdDate = normalizeDate(raw.createdDate) || todayISO(now);
    var dueRaw = raw.dueDate == null ? "" : String(raw.dueDate).trim();
    var dueDate = dueRaw ? normalizeDate(dueRaw) : "";
    var id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 80) : uid();
    return {
      id: id,
      text: text,
      createdDate: createdDate,
      dueDate: dueDate,
      done: asDone(raw.done),
      updatedAt: normalizeStamp(raw.updatedAt)
    };
  }

  function mergeSnapshots(local, remote) {
    var deletedAt = {};
    function collectDeleted(list) {
      (list || []).forEach(function (item) {
        if (!item || typeof item.id !== "string") return;
        var at = normalizeStamp(item.at);
        if (!at) return;
        if (!deletedAt[item.id] || deletedAt[item.id] < at) deletedAt[item.id] = at;
      });
    }
    collectDeleted(local && local.deleted);
    collectDeleted(remote && remote.deleted);

    var byId = {};
    function collectTodos(list) {
      (list || []).forEach(function (item) {
        var todo = sanitize(item);
        if (!todo) return;
        var previous = byId[todo.id];
        if (!previous || (todo.updatedAt || "") >= (previous.updatedAt || "")) byId[todo.id] = todo;
      });
    }
    collectTodos(local && local.todos);
    collectTodos(remote && remote.todos);

    var todos = [];
    Object.keys(byId).forEach(function (id) {
      var todo = byId[id];
      if (deletedAt[id] && deletedAt[id] >= (todo.updatedAt || "")) return;
      todos.push(todo);
    });
    var deleted = Object.keys(deletedAt).map(function (id) {
      return { id: id, at: deletedAt[id] };
    });
    deleted.sort(function (a, b) {
      if (a.at === b.at) return a.id < b.id ? -1 : 1;
      return a.at < b.at ? -1 : 1;
    });
    if (deleted.length > 500) deleted = deleted.slice(deleted.length - 500);
    return { todos: todos, deleted: deleted };
  }

  function dueStatus(todo, today) {
    var current = today || todayISO();
    if (todo.done) return "done";
    if (!todo.dueDate) return "none";
    if (todo.dueDate < current) return "overdue";
    if (todo.dueDate === current) return "today";
    return "upcoming";
  }

  function badgeFor(todo, today) {
    var status = dueStatus(todo, today);
    if (status === "overdue") return { status: status, label: "已過期" };
    if (status === "today") return { status: status, label: "今天到期" };
    if (status === "done") return { status: status, label: "已處理" };
    if (status === "none") return { status: status, label: "無結束日" };
    return { status: status, label: "" };
  }

  function matchesFilter(todo, filter) {
    if (filter === "open") return !todo.done;
    if (filter === "done") return todo.done;
    return true;
  }

  function compareTodo(a, b) {
    var ad = a.dueDate || "9999-99-99";
    var bd = b.dueDate || "9999-99-99";
    if (ad !== bd) return ad < bd ? -1 : 1;
    if (a.createdDate !== b.createdDate) return a.createdDate < b.createdDate ? -1 : 1;
    if (a.id === b.id) return 0;
    return a.id < b.id ? -1 : 1;
  }

  function sortTodos(list) {
    return list.slice().sort(compareTodo);
  }

  function monthCells(year, monthIndex) {
    var first = new Date(year, monthIndex, 1);
    var offset = (first.getDay() + 6) % 7;
    var start = new Date(year, monthIndex, 1 - offset);
    var cells = [];
    for (var i = 0; i < 42; i += 1) {
      var date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      cells.push({
        iso: dateToISO(date),
        day: date.getDate(),
        inMonth: date.getMonth() === monthIndex
      });
    }
    return cells;
  }

  return {
    todayISO: todayISO,
    normalizeDate: normalizeDate,
    weekdayLabel: weekdayLabel,
    formatLong: formatLong,
    monthKey: monthKey,
    uid: uid,
    sanitize: sanitize,
    normalizeStamp: normalizeStamp,
    mergeSnapshots: mergeSnapshots,
    dueStatus: dueStatus,
    badgeFor: badgeFor,
    matchesFilter: matchesFilter,
    sortTodos: sortTodos,
    monthCells: monthCells
  };
})();
