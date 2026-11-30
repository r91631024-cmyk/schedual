"use strict";

(function () {
  if (typeof Schedual === "undefined" || typeof SchedualSync === "undefined") {
    alert("頁面腳本沒有完整載入。");
    return;
  }

  var STORAGE_KEY = "schedual.todos.v1";
  var UI_KEY = "schedual.ui.v1";

  var todos = [];
  var deleted = [];
  var booting = true;
  var syncing = false;
  var syncQueued = false;
  var syncMode = "";
  var syncTimer = 0;
  var pollTimer = 0;
  var filter = "all";
  var view = "list";
  var now = new Date();
  var monthCursor = new Date(now.getFullYear(), now.getMonth(), 1);
  var openDayISO = null;
  var returnToDay = null;
  var toastTimer = 0;

  var createForm = document.getElementById("create-form");
  var createText = document.getElementById("create-text");
  var createDate = document.getElementById("create-date");
  var createDue = document.getElementById("create-due");
  var stats = document.getElementById("stats");
  var viewListBtn = document.getElementById("view-list");
  var viewCalendarBtn = document.getElementById("view-calendar");
  var filterAll = document.getElementById("filter-all");
  var filterOpen = document.getElementById("filter-open");
  var filterDone = document.getElementById("filter-done");
  var panelList = document.getElementById("panel-list");
  var panelCalendar = document.getElementById("panel-calendar");
  var listRoot = document.getElementById("list-root");
  var calendarTitle = document.getElementById("calendar-title");
  var calendarCount = document.getElementById("calendar-count");
  var calendarGrid = document.getElementById("calendar-grid");
  var undatedWrap = document.getElementById("undated-wrap");
  var undatedRoot = document.getElementById("undated-root");
  var prevMonthBtn = document.getElementById("prev-month");
  var nextMonthBtn = document.getElementById("next-month");
  var todayMonthBtn = document.getElementById("today-month");
  var syncNote = document.getElementById("sync-note");
  var accountLabel = document.getElementById("account-label");
  var loginBtn = document.getElementById("login-btn");
  var logoutBtn = document.getElementById("logout-btn");
  var loginDialog = document.getElementById("login-dialog");
  var loginForm = document.getElementById("login-form");
  var loginToken = document.getElementById("login-token");
  var loginError = document.getElementById("login-error");
  var loginCancel = document.getElementById("login-cancel");
  var exportBtn = document.getElementById("export-btn");
  var importBtn = document.getElementById("import-btn");
  var importFile = document.getElementById("import-file");
  var toast = document.getElementById("toast");
  var dayDialog = document.getElementById("day-dialog");
  var dayForm = document.getElementById("day-form");
  var dayTitle = document.getElementById("day-title");
  var dayList = document.getElementById("day-list");
  var dayText = document.getElementById("day-text");
  var dayCreated = document.getElementById("day-created");
  var dayDue = document.getElementById("day-due");
  var dayClose = document.getElementById("day-close");
  var editDialog = document.getElementById("edit-dialog");
  var editForm = document.getElementById("edit-form");
  var editId = document.getElementById("edit-id");
  var editText = document.getElementById("edit-text");
  var editCreated = document.getElementById("edit-created");
  var editDue = document.getElementById("edit-due");
  var editCancel = document.getElementById("edit-cancel");
  var editDelete = document.getElementById("edit-delete");

  function el(tag, props) {
    var node = document.createElement(tag);
    var children = Array.prototype.slice.call(arguments, 2);
    if (props) {
      Object.keys(props).forEach(function (key) {
        var value = props[key];
        if (value == null || value === false) return;
        if (key === "class") node.className = value;
        else if (key === "dataset") {
          Object.keys(value).forEach(function (dataKey) {
            node.dataset[dataKey] = value[dataKey];
          });
        } else if (key === "checked") node.checked = true;
        else node.setAttribute(key, value === true ? "" : String(value));
      });
    }
    children.forEach(function (child) {
      appendChild(node, child);
    });
    return node;
  }

  function appendChild(node, child) {
    if (child == null || child === false) return;
    if (Array.isArray(child)) {
      child.forEach(function (nested) { appendChild(node, nested); });
      return;
    }
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }

  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (error) {
      return fallback;
    }
  }

  function adopt(list) {
    var seen = {};
    var cleaned = [];
    list.forEach(function (item) {
      var todo = Schedual.sanitize(item);
      if (!todo) return;
      while (seen[todo.id]) todo.id = Schedual.uid();
      seen[todo.id] = true;
      cleaned.push(todo);
    });
    return cleaned;
  }

  function cleanDeleted(list) {
    var latest = {};
    (list || []).forEach(function (item) {
      if (!item || typeof item.id !== "string") return;
      var at = Schedual.normalizeStamp(item.at);
      if (!at) return;
      if (!latest[item.id] || latest[item.id] < at) latest[item.id] = at;
    });
    return Object.keys(latest).map(function (id) {
      return { id: id, at: latest[id] };
    });
  }

  function loadState() {
    var raw = readJson(STORAGE_KEY, { todos: [], deleted: [] });
    var todoList = Array.isArray(raw) ? raw : (raw && raw.todos) || [];
    var deletedList = Array.isArray(raw) ? [] : (raw && raw.deleted) || [];
    return {
      todos: adopt(todoList),
      deleted: cleanDeleted(deletedList)
    };
  }

  function snapshot() {
    return { todos: todos, deleted: deleted };
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot()));
    } catch (error) {
      alert("無法儲存到瀏覽器，可能是儲存空間不足。");
    }
  }

  function saveTodos() {
    persist();
    if (!booting) scheduleSync();
  }

  function stampTodo(todo) {
    todo.updatedAt = new Date().toISOString();
  }

  function sameSnapshot(left, right) {
    return JSON.stringify(left.todos) === JSON.stringify(right.todos) &&
      JSON.stringify(left.deleted) === JSON.stringify(right.deleted);
  }

  function setSyncStatus(message) {
    syncMode = message;
    renderAccount();
  }

  function explainSyncError(error) {
    if (error && error.status === 401) {
      SchedualSync.logout();
      stopPolling();
      renderAccount();
    }
    setSyncStatus(error && error.message ? error.message : "同步失敗");
    showToast(error && error.message ? error.message : "同步失敗");
  }

  function finishSync() {
    syncing = false;
    if (syncQueued) {
      syncQueued = false;
      pushSync();
    }
  }

  function pushSync() {
    if (!SchedualSync.token()) return;
    if (syncing) {
      syncQueued = true;
      return;
    }
    syncing = true;
    setSyncStatus("同步中…");
    var local = snapshot();
    SchedualSync.readSnapshot().then(function (remote) {
      var merged = Schedual.mergeSnapshots(local, remote || { todos: [], deleted: [] });
      todos = merged.todos;
      deleted = merged.deleted;
      persist();
      render();
      return SchedualSync.writeSnapshot(merged);
    }).then(function () {
      setSyncStatus("已同步");
    }).catch(explainSyncError).then(finishSync);
  }

  function pullSync() {
    if (!SchedualSync.token() || syncing) return Promise.resolve();
    syncing = true;
    setSyncStatus("正在讀取最新資料…");
    return SchedualSync.readSnapshot().then(function (remote) {
      var merged = Schedual.mergeSnapshots(snapshot(), remote || { todos: [], deleted: [] });
      var remoteChanged = !sameSnapshot(merged, remote || { todos: [], deleted: [] });
      todos = merged.todos;
      deleted = merged.deleted;
      persist();
      render();
      setSyncStatus(remoteChanged ? "同步中…" : "已同步");
      if (remoteChanged) return SchedualSync.writeSnapshot(merged).then(function () {
        setSyncStatus("已同步");
      });
    }).catch(explainSyncError).then(finishSync);
  }

  function scheduleSync() {
    if (!SchedualSync.token()) return;
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(pushSync, 600);
  }

  function startPolling() {
    stopPolling();
    if (!SchedualSync.token()) return;
    pollTimer = window.setInterval(function () {
      if (document.visibilityState !== "hidden") pullSync();
    }, 20000);
  }

  function stopPolling() {
    window.clearInterval(pollTimer);
    pollTimer = 0;
  }

  function renderAccount() {
    var name = SchedualSync.user();
    var signedIn = !!SchedualSync.token() && !!name;
    loginBtn.hidden = signedIn;
    logoutBtn.hidden = !signedIn;
    accountLabel.hidden = !signedIn;
    accountLabel.textContent = signedIn ? ("GitHub · " + name) : "";
    if (!signedIn) {
      syncNote.textContent = "尚未登入。這台瀏覽器會先記住事項；登入 GitHub 後，其他裝置也能看到同一份最新資料。";
      return;
    }
    syncNote.textContent = syncMode
      ? ("已登入 " + name + " · " + syncMode)
      : ("已登入 " + name + "。資料存在你的 GitHub，其他裝置登入後會看到最新清單。");
  }

  function saveUi() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ view: view, filter: filter }));
    } catch (error) {
      /* 偏好設定存不下時，不影響事項本身。 */
    }
  }

  function showToast(message) {
    toast.textContent = message;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toast.hidden = true;
    }, 2200);
  }

  function visible(list) {
    return Schedual.sortTodos(list.filter(function (todo) {
      return Schedual.matchesFilter(todo, filter);
    }));
  }

  function emptyBlock(title, detail) {
    return el("div", { class: "empty" }, el("strong", null, title), detail);
  }

  function renderTodoCard(todo, fromDay) {
    var badge = Schedual.badgeFor(todo);
    var check = el("input", {
      class: "check",
      type: "checkbox",
      checked: todo.done,
      title: todo.done ? "改回未處理" : "標記為處理完",
      "aria-label": todo.done ? "改回未處理" : "標記為處理完"
    });
    check.addEventListener("change", function () {
      toggleDone(todo.id);
    });

    var badges = null;
    if (badge.label) badges = el("span", { class: "badge " + badge.status }, badge.label);

    var editBtn = el("button", { type: "button", class: "btn secondary" }, "編輯");
    editBtn.addEventListener("click", function () {
      openEdit(todo.id, fromDay ? todo.dueDate : null);
    });
    var deleteBtn = el("button", { type: "button", class: "btn danger" }, "刪除");
    deleteBtn.addEventListener("click", function () {
      removeTodo(todo.id);
    });

    var dueText = todo.dueDate
      ? "結束日期 " + Schedual.formatLong(todo.dueDate) + "（" + Schedual.weekdayLabel(todo.dueDate) + "）"
      : "結束日期 未設定";

    return el(
      "article",
      { class: "todo " + badge.status, dataset: { status: badge.status, todoId: todo.id } },
      el("label", { class: "check-label" }, check, el("span", null, todo.done ? "已完成" : "處理完")),
      el(
        "div",
        { class: "todo-body" },
        badges,
        el("p", { class: "todo-text" }, todo.text),
        el(
          "div",
          { class: "meta" },
          el("span", null, "填入日期 " + Schedual.formatLong(todo.createdDate)),
          el("span", null, dueText)
        ),
        el("div", { class: "todo-actions" }, editBtn, deleteBtn)
      )
    );
  }

  function renderGroup(title, items, emptyTitle, emptyDetail) {
    var group = el("section", { class: "group" }, el("h3", null, title + " " + items.length));
    if (!items.length) group.append(emptyBlock(emptyTitle, emptyDetail));
    else items.forEach(function (todo) { group.append(renderTodoCard(todo, false)); });
    return group;
  }

  function renderList() {
    listRoot.replaceChildren();
    if (!todos.length) {
      listRoot.append(emptyBlock("還沒有任何事項", "在表單寫下第一件要做的事，它會自動存在這台瀏覽器。"));
      return;
    }
    var openItems = visible(todos.filter(function (todo) { return !todo.done; }));
    var doneItems = visible(todos.filter(function (todo) { return todo.done; }));
    if (filter !== "done") {
      listRoot.append(renderGroup("未處理", openItems, "目前沒有未處理的事項", "新的事項會出現在這裡。"));
    }
    if (filter === "done" || doneItems.length) {
      listRoot.append(renderGroup("已處理", doneItems, "還沒有已處理的事項", "勾選「處理完」後，事項會移到這裡並加上刪除線。"));
    }
  }

  function weekdayIndex(iso) {
    var parts = iso.split("-");
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])).getDay();
  }

  function renderCalendar() {
    var year = monthCursor.getFullYear();
    var monthIndex = monthCursor.getMonth();
    var key = Schedual.monthKey(year, monthIndex);
    var today = Schedual.todayISO();
    var cells = Schedual.monthCells(year, monthIndex);
    calendarTitle.textContent = year + "年" + (monthIndex + 1) + "月";
    var monthItems = visible(todos.filter(function (todo) {
      return todo.dueDate && todo.dueDate.indexOf(key) === 0;
    }));
    calendarCount.textContent = "這個月 " + monthItems.length + " 筆";
    calendarGrid.replaceChildren();

    cells.forEach(function (cell) {
      var items = visible(todos.filter(function (todo) { return todo.dueDate === cell.iso; }));
      var classes = ["day"];
      var week = weekdayIndex(cell.iso);
      if (!cell.inMonth) classes.push("is-outside");
      if (week === 0 || week === 6) classes.push("is-weekend");
      if (cell.iso === today) classes.push("is-today");
      if (cell.iso === openDayISO) classes.push("is-selected");
      var button = el("button", {
        type: "button",
        class: classes.join(" "),
        "data-date": cell.iso,
        "aria-label": Schedual.formatLong(cell.iso) + " " + Schedual.weekdayLabel(cell.iso) + "，" + items.length + " 筆事項"
      }, el("span", { class: "num" }, String(cell.day)));
      items.slice(0, 3).forEach(function (todo) {
        button.append(el("span", {
          class: "pill " + Schedual.dueStatus(todo, today),
          title: todo.text
        }, todo.text.replace(/\s+/g, " ")));
      });
      if (items.length > 3) button.append(el("span", { class: "more" }, "還有 " + (items.length - 3) + " 筆"));
      button.addEventListener("click", function () {
        if (!cell.inMonth) {
          var parts = cell.iso.split("-");
          monthCursor = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
        }
        openDay(cell.iso);
      });
      calendarGrid.append(button);
    });

    var undated = visible(todos.filter(function (todo) { return !todo.dueDate; }));
    undatedRoot.replaceChildren();
    undatedWrap.hidden = undated.length === 0;
    undated.forEach(function (todo) { undatedRoot.append(renderTodoCard(todo, false)); });
  }

  function renderChrome() {
    var openCount = todos.filter(function (todo) { return !todo.done; }).length;
    filterAll.textContent = "全部 " + todos.length;
    filterOpen.textContent = "未處理 " + openCount;
    filterDone.textContent = "已處理 " + (todos.length - openCount);
    filterAll.setAttribute("aria-pressed", filter === "all" ? "true" : "false");
    filterOpen.setAttribute("aria-pressed", filter === "open" ? "true" : "false");
    filterDone.setAttribute("aria-pressed", filter === "done" ? "true" : "false");
    viewListBtn.setAttribute("aria-pressed", view === "list" ? "true" : "false");
    viewCalendarBtn.setAttribute("aria-pressed", view === "calendar" ? "true" : "false");
    panelList.hidden = view !== "list";
    panelCalendar.hidden = view !== "calendar";
    stats.textContent = "共 " + todos.length + " 筆 · 未處理 " + openCount + " 筆";
    renderAccount();
  }

  function render() {
    renderChrome();
    renderList();
    renderCalendar();
    if (dayDialog.open && openDayISO) fillDay(openDayISO, false);
    saveUi();
  }

  function findTodo(id) {
    return todos.find(function (item) { return item.id === id; });
  }

  function toggleDone(id) {
    var todo = findTodo(id);
    if (!todo) return;
    todo.done = !todo.done;
    stampTodo(todo);
    saveTodos();
    render();
  }

  function removeTodo(id) {
    var todo = findTodo(id);
    if (!todo) return false;
    var preview = todo.text.replace(/\s+/g, " ");
    if (preview.length > 80) preview = preview.slice(0, 80) + "…";
    if (!window.confirm("確定要刪除這筆事項嗎？\n\n" + preview + "\n\n刪除後無法復原。")) return false;
    todos = todos.filter(function (item) { return item.id !== id; });
    deleted.push({ id: id, at: new Date().toISOString() });
    if (deleted.length > 500) deleted = deleted.slice(deleted.length - 500);
    saveTodos();
    render();
    showToast("已刪除");
    return true;
  }

  function rememberMonth(dueDate) {
    if (!dueDate) return;
    var parts = dueDate.split("-");
    monthCursor = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
  }

  function addTodo(data) {
    var created = {
      id: Schedual.uid(),
      text: data.text,
      createdDate: data.createdDate,
      dueDate: data.dueDate,
      done: false
    };
    stampTodo(created);
    todos.push(created);
    rememberMonth(data.dueDate);
    saveTodos();
    render();
    showToast("已新增事項");
  }

  function updateTodo(id, data) {
    var todo = findTodo(id);
    if (!todo) return;
    todo.text = data.text;
    todo.createdDate = data.createdDate;
    todo.dueDate = data.dueDate;
    stampTodo(todo);
    rememberMonth(data.dueDate);
    saveTodos();
    render();
    showToast("已儲存變更");
  }

  function readFields(textEl, createdEl, dueEl) {
    textEl.setCustomValidity("");
    createdEl.setCustomValidity("");
    dueEl.setCustomValidity("");
    var text = textEl.value.trim().slice(0, 20000);
    if (!text) {
      textEl.setCustomValidity("請填寫事項內容");
      textEl.reportValidity();
      return null;
    }
    var createdDate = Schedual.normalizeDate(createdEl.value);
    if (!createdDate) {
      createdEl.setCustomValidity("請選擇填入日期");
      createdEl.reportValidity();
      return null;
    }
    var dueDate = "";
    if (dueEl.value) {
      dueDate = Schedual.normalizeDate(dueEl.value);
      if (!dueDate) {
        dueEl.setCustomValidity("結束日期不正確");
        dueEl.reportValidity();
        return null;
      }
    }
    return { text: text, createdDate: createdDate, dueDate: dueDate };
  }

  function fillDay(iso, resetForm) {
    openDayISO = iso;
    dayTitle.textContent = Schedual.formatLong(iso) + " " + Schedual.weekdayLabel(iso);
    var all = Schedual.sortTodos(todos.filter(function (todo) { return todo.dueDate === iso; }));
    var shown = all.filter(function (todo) { return Schedual.matchesFilter(todo, filter); });
    dayList.replaceChildren();
    if (!shown.length) dayList.append(emptyBlock("這一天目前沒有事項", "可以在下方直接新增。"));
    else shown.forEach(function (todo) { dayList.append(renderTodoCard(todo, true)); });
    if (all.length > shown.length) {
      dayList.append(el("p", { class: "note" }, "另有 " + (all.length - shown.length) + " 筆因篩選條件沒有顯示。"));
    }
    if (resetForm) {
      dayText.value = "";
      dayText.setCustomValidity("");
      dayCreated.value = Schedual.todayISO();
      dayDue.value = iso;
    }
  }

  function openDay(iso) {
    var shouldReset = !dayDialog.open || openDayISO !== iso;
    fillDay(iso, shouldReset);
    if (!dayDialog.open) dayDialog.showModal();
    renderCalendar();
  }

  function openEdit(id, backToDay) {
    var todo = findTodo(id);
    if (!todo) return;
    returnToDay = backToDay || null;
    editId.value = todo.id;
    editText.value = todo.text;
    editCreated.value = todo.createdDate;
    editDue.value = todo.dueDate || "";
    editText.setCustomValidity("");
    editCreated.setCustomValidity("");
    editDue.setCustomValidity("");
    if (dayDialog.open) dayDialog.close();
    if (!editDialog.open) editDialog.showModal();
    window.setTimeout(function () { editText.focus(); }, 0);
  }

  function closeOnBackdrop(dialog) {
    dialog.addEventListener("click", function (event) {
      if (event.target !== dialog) return;
      var rect = dialog.getBoundingClientRect();
      var inside = rect.top <= event.clientY && event.clientY <= rect.bottom &&
        rect.left <= event.clientX && event.clientX <= rect.right;
      if (!inside) dialog.close();
    });
  }

  function exportBackup() {
    var payload = {
      app: "schedual",
      version: 1,
      exportedAt: new Date().toISOString(),
      todos: todos
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    var link = document.createElement("a");
    var url = URL.createObjectURL(blob);
    link.href = url;
    link.download = "待辦備份-" + Schedual.todayISO() + ".json";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("已匯出 JSON 備份");
  }

  function importBackup() {
    var file = importFile.files && importFile.files[0];
    importFile.value = "";
    if (!file) return;
    var reader = new FileReader();
    reader.onerror = function () {
      alert("無法讀取這個檔案。");
    };
    reader.onload = function () {
      try {
        var parsed = JSON.parse(String(reader.result).replace(/^\uFEFF/, ""));
        var list = Array.isArray(parsed) ? parsed : parsed && parsed.todos;
        if (!Array.isArray(list)) throw new Error("format");
        var cleaned = adopt(list);
        if (list.length && !cleaned.length) throw new Error("empty");
        var ok = window.confirm("將以備份檔中的 " + cleaned.length + " 筆事項取代目前的 " + todos.length + " 筆，確定要還原嗎？");
        if (!ok) return;
        var now = new Date().toISOString();
        var incoming = {};
        cleaned.forEach(function (todo) {
          incoming[todo.id] = true;
          if (!todo.updatedAt) todo.updatedAt = now;
        });
        todos.forEach(function (todo) {
          if (!incoming[todo.id]) deleted.push({ id: todo.id, at: now });
        });
        todos = cleaned;
        saveTodos();
        render();
        showToast("已匯入還原");
      } catch (error) {
        alert("這個檔案不是有效的待辦 JSON 備份。");
      }
    };
    reader.readAsText(file);
  }

  function scrollTodayIntoView() {
    if (view !== "calendar") return;
    var todayCell = calendarGrid.querySelector(".day.is-today");
    if (todayCell && todayCell.scrollIntoView) {
      todayCell.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  function bind() {
    createDate.value = Schedual.todayISO();
    [createText, editText, dayText].forEach(function (node) {
      node.addEventListener("input", function () { node.setCustomValidity(""); });
    });

    createForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var data = readFields(createText, createDate, createDue);
      if (!data) return;
      addTodo(data);
      createForm.reset();
      createDate.value = Schedual.todayISO();
      createText.focus();
    });

    viewListBtn.addEventListener("click", function () {
      view = "list";
      render();
    });
    viewCalendarBtn.addEventListener("click", function () {
      view = "calendar";
      render();
      scrollTodayIntoView();
    });
    filterAll.addEventListener("click", function () {
      filter = "all";
      render();
    });
    filterOpen.addEventListener("click", function () {
      filter = "open";
      render();
    });
    filterDone.addEventListener("click", function () {
      filter = "done";
      render();
    });

    prevMonthBtn.addEventListener("click", function () {
      monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() - 1, 1);
      render();
    });
    nextMonthBtn.addEventListener("click", function () {
      monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 1);
      render();
    });
    todayMonthBtn.addEventListener("click", function () {
      var today = new Date();
      monthCursor = new Date(today.getFullYear(), today.getMonth(), 1);
      render();
      scrollTodayIntoView();
    });

    exportBtn.addEventListener("click", exportBackup);
    importBtn.addEventListener("click", function () { importFile.click(); });
    importFile.addEventListener("change", importBackup);

    dayClose.addEventListener("click", function () { dayDialog.close(); });
    dayForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var data = readFields(dayText, dayCreated, dayDue);
      if (!data) return;
      var due = data.dueDate;
      addTodo(data);
      if (due && due !== openDayISO) openDay(due);
      else {
        dayText.value = "";
        dayText.focus();
      }
    });

    editCancel.addEventListener("click", function () { editDialog.close(); });
    editDelete.addEventListener("click", function () {
      if (removeTodo(editId.value)) editDialog.close();
    });
    editForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var data = readFields(editText, editCreated, editDue);
      if (!data) return;
      updateTodo(editId.value, data);
      editDialog.close();
    });

    dayDialog.addEventListener("close", function () {
      openDayISO = null;
      if (!returnToDay) renderCalendar();
    });
    editDialog.addEventListener("close", function () {
      var back = returnToDay;
      returnToDay = null;
      if (back) openDay(back);
    });
    closeOnBackdrop(dayDialog);
    closeOnBackdrop(editDialog);

    loginBtn.addEventListener("click", function () {
      loginError.hidden = true;
      loginToken.value = "";
      if (!loginDialog.open) loginDialog.showModal();
      window.setTimeout(function () { loginToken.focus(); }, 0);
    });
    loginCancel.addEventListener("click", function () { loginDialog.close(); });
    closeOnBackdrop(loginDialog);
    loginForm.addEventListener("submit", function (event) {
      event.preventDefault();
      loginError.hidden = true;
      var submit = loginForm.querySelector("button[type='submit']");
      submit.disabled = true;
      SchedualSync.login(loginToken.value).then(function () {
        loginToken.value = "";
        loginDialog.close();
        booting = false;
        startPolling();
        return pullSync();
      }).then(function () {
        showToast("已登入，資料已同步");
      }).catch(function (error) {
        loginError.textContent = error && error.message ? error.message : "登入失敗";
        loginError.hidden = false;
      }).then(function () {
        submit.disabled = false;
        renderAccount();
      });
    });
    logoutBtn.addEventListener("click", function () {
      if (!window.confirm("確定要登出嗎？\n\n這台裝置會留下目前的清單，但不再和 GitHub 同步。")) return;
      SchedualSync.logout();
      stopPolling();
      window.clearTimeout(syncTimer);
      setSyncStatus("");
      showToast("已登出");
    });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") pullSync();
    });

    window.addEventListener("storage", function (event) {
      if (event.key !== STORAGE_KEY) return;
      var state = loadState();
      todos = state.todos;
      deleted = state.deleted;
      render();
    });
  }

  var savedUi = readJson(UI_KEY, {});
  if (savedUi && (savedUi.filter === "all" || savedUi.filter === "open" || savedUi.filter === "done")) {
    filter = savedUi.filter;
  }
  if (savedUi && (savedUi.view === "list" || savedUi.view === "calendar")) view = savedUi.view;
  var state = loadState();
  todos = state.todos;
  deleted = state.deleted;
  todos.forEach(function (todo) {
    if (!todo.updatedAt) stampTodo(todo);
  });
  var stored = readJson(STORAGE_KEY, null);
  if (JSON.stringify(stored) !== JSON.stringify(snapshot())) persist();
  bind();
  render();
  if (SchedualSync.token()) {
    if (!SchedualSync.user()) {
      SchedualSync.login(SchedualSync.token()).catch(function () { renderAccount(); });
    }
    startPolling();
    pullSync().then(function () {
      booting = false;
    });
  } else {
    booting = false;
  }
})();
