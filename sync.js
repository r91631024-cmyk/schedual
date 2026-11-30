var SchedualSync = (function () {
  "use strict";

  var TOKEN_KEY = "schedual.github.token";
  var GIST_KEY = "schedual.github.gist";
  var USER_KEY = "schedual.github.user";
  var FILE_NAME = "schedual-todos.json";
  var MARKER = "schedual-todos";

  function token() {
    try {
      return localStorage.getItem(TOKEN_KEY) || "";
    } catch (error) {
      return "";
    }
  }

  function user() {
    try {
      return localStorage.getItem(USER_KEY) || "";
    } catch (error) {
      return "";
    }
  }

  function api(path, options) {
    var settings = options || {};
    return fetch("https://api.github.com" + path, {
      method: settings.method || "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: "Bearer " + token(),
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json"
      },
      body: settings.body ? JSON.stringify(settings.body) : undefined
    }).then(function (response) {
      if (response.status === 204) return null;
      return response.json().catch(function () { return {}; }).then(function (body) {
        if (!response.ok) {
          var error = new Error((body && body.message) || "GitHub 沒有接受這次請求");
          error.status = response.status;
          throw error;
        }
        return body;
      });
    });
  }

  function rememberUser(profile) {
    localStorage.setItem(USER_KEY, profile && profile.login ? profile.login : "");
  }

  function login(rawToken) {
    var value = String(rawToken || "").replace(/^bearer\s+/i, "").replace(/\s+/g, "");
    if (!value || value.length < 20) return Promise.reject(normalizeError({ status: 400 }));
    localStorage.setItem(TOKEN_KEY, value);
    return api("/user").then(function (profile) {
      rememberUser(profile);
      return profile;
    }).catch(function (error) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      throw normalizeError(error);
    });
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(GIST_KEY);
  }

  function normalizeError(error) {
    var status = error && error.status;
    var friendly = new Error("目前無法連到 GitHub，這台裝置的修改會先留著。");
    friendly.status = status || 0;
    if (status === 401 || status === 400) friendly.message = "權杖無效或已過期，請重新登入。";
    if (status === 403) friendly.message = "這支權杖沒有 Gist 權限。請重新建立，並只勾選 gist。";
    if (status === 404) friendly.message = "找不到同步檔案，將建立一份新的。";
    return friendly;
  }

  function searchGists(page) {
    return api("/gists?per_page=100&page=" + page).then(function (gists) {
      var list = gists || [];
      var found = null;
      list.some(function (gist) {
        var matched = gist.description === MARKER || (gist.files && gist.files[FILE_NAME]);
        if (matched) found = gist;
        return matched;
      });
      if (found) {
        localStorage.setItem(GIST_KEY, found.id);
        return found.id;
      }
      if (list.length === 100 && page < 3) return searchGists(page + 1);
      return "";
    });
  }

  function gistId() {
    var saved = "";
    try { saved = localStorage.getItem(GIST_KEY) || ""; } catch (error) { saved = ""; }
    if (!saved) return searchGists(1);
    return api("/gists/" + saved).then(function () {
      return saved;
    }).catch(function (error) {
      if (error.status !== 404) throw error;
      localStorage.removeItem(GIST_KEY);
      return searchGists(1);
    });
  }

  function emptySnapshot() {
    return { todos: [], deleted: [] };
  }

  function readSnapshot() {
    if (!token()) return Promise.resolve(null);
    return gistId().then(function (id) {
      if (!id) return emptySnapshot();
      return api("/gists/" + id).then(function (gist) {
        var file = gist.files && gist.files[FILE_NAME];
        if (!file || typeof file.content !== "string" || !file.content) return emptySnapshot();
        var parsed = JSON.parse(file.content);
        return {
          todos: parsed && Array.isArray(parsed.todos) ? parsed.todos : [],
          deleted: parsed && Array.isArray(parsed.deleted) ? parsed.deleted : []
        };
      });
    }).catch(function (error) {
      throw normalizeError(error);
    });
  }

  function writeSnapshot(snapshot) {
    if (!token()) return Promise.resolve();
    var files = {};
    files[FILE_NAME] = {
      content: JSON.stringify({
        app: "schedual",
        version: 1,
        updatedAt: new Date().toISOString(),
        todos: snapshot.todos || [],
        deleted: snapshot.deleted || []
      })
    };
    return gistId().then(function (id) {
      if (!id) {
        return api("/gists", {
          method: "POST",
          body: {
            description: MARKER,
            public: false,
            files: files
          }
        }).then(function (gist) {
          localStorage.setItem(GIST_KEY, gist.id);
        });
      }
      return api("/gists/" + id, {
        method: "PATCH",
        body: { files: files }
      });
    }).catch(function (error) {
      throw normalizeError(error);
    });
  }

  return {
    token: token,
    user: user,
    login: login,
    logout: logout,
    readSnapshot: readSnapshot,
    writeSnapshot: writeSnapshot
  };
})();
