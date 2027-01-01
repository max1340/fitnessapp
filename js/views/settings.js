import { openRecovery, recoveryTitle, recoverySub } from "./recovery.js";
﻿import { h, clear, sheet, toast, confirmDialog, parseNum, fmtNum, fmtDate, fmtRest, icon, haptic } from "../ui.js";
import { state, updateSettings, unitLabel, logoutProfile, doneSessions, pendingCount, waitForSync, flushOfflineQueue, logBodyweight, deleteAccount, updateDisplayName, userUnit, fmtWeight, APP_VERSION } from "../store.js";
import { fromKg, formatNum, bodyweightToKg, bodyweightLimits } from "../metrics.js";
import { authErrorMessage, sendReset } from "../auth.js";
import { t, getLang } from "../i18n.js";
import { isStandalone, promptPwaInstall } from "../pwa.js";
import { saveCsv, saveJson } from "../files.js";
import { foodStrings } from "../foodStrings.js";
import * as food from "../foodServer.js";
import { openPage } from "../pages.js";
import { watchAvailable, watchOn, turnWatchOn, turnWatchOff } from "../watch.js";


export function applyTheme() {
  const tMode = state.settings.theme;
  const dark = tMode === "dark" || (tMode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? "#0b0b0c" : "#f6f6f7";
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

/** Удаление аккаунта: повторный ввод пароля (reauthenticate) → удаление данных → deleteUser. */
function openDeleteAccount() {
  const passInp = h("input", { type: "password", autocomplete: "current-password", placeholder: t("auth.passwordPlaceholder") });
  const errEl = h("p", { class: "error", hidden: true });
  const delBtn = h("button", { class: "btn primary danger", type: "submit" }, t("settings.deleteAccountOk"));
  let dsh = null;
  const form = h("form", {
    class: "stack",
    onsubmit: async ev => {
      ev.preventDefault();
      errEl.hidden = true;
      if (!passInp.value) { errEl.textContent = t("auth.errFillAll"); errEl.hidden = false; return; }
      delBtn.disabled = true;
      try {
        await deleteAccount(passInp.value);
        passInp.value = "";
        haptic("warning");
        toast(t("settings.deleteAccountDone"));
        if (dsh) dsh.close();
        document.querySelectorAll("#sheets .sheet-wrap").forEach(n => n.remove());
        document.body.classList.remove("sheet-open");
      } catch (err) {
        haptic("error");
        errEl.textContent = authErrorMessage(err);
        errEl.hidden = false;
        delBtn.disabled = false;
      }
    }
  },
    h("p", { class: "confirm-text" }, t("settings.deleteAccountWarn")),
    h("label", { class: "field" }, h("span", {}, t("settings.passwordLabel")), passInp),
    errEl,
    h("div", { class: "row gap" },
      h("button", { class: "btn", type: "button", onclick: () => dsh && dsh.close() }, t("common.cancel")),
      delBtn));
  dsh = sheet(form, { title: t("settings.deleteAccount") });
}

/** Смена пароля: подтверждение отправки ссылки на email */
async function changePassword() {
  const email = state.user?.email;
  if (!email) {
    toast(t("auth.errFillAll"));
    return;
  }
  const ok = await confirmDialog(t("settings.changePasswordConfirm", { email }), { ok: t("settings.changePassword") });
  if (!ok) return;
  try {
    await sendReset(email);
    haptic("success");
    toast(t("settings.changePasswordSent", { email }));
  } catch (err) {
    haptic("error");
    toast(authErrorMessage(err));
  }
}

/** Модальное окно профиля: просмотр статистики и редактирование имени */
function openProfileSheet(onUpdate) {
  const curName = state.user?.displayName || "";
  const curEmail = state.user?.email || "—";
  const nameInp = h("input", {
    type: "text",
    class: "auth-input",
    value: curName,
    placeholder: t("auth.namePlaceholder")
  });
  let prSheet = null;
  const saveBtn = h("button", {
    class: "btn primary",
    type: "button",
    onclick: async () => {
      const nextName = nameInp.value.trim();
      if (!nextName) return;
      saveBtn.disabled = true;
      try {
        const { synced } = await updateDisplayName(nextName);
        haptic(synced ? "success" : "warning");
        toast(t(synced ? "settings.nameSaved" : "app.syncStatusPending"));
        if (onUpdate) onUpdate();
        if (prSheet) prSheet.close();
      } catch (err) {
        haptic("error");
        toast(authErrorMessage(err));
        saveBtn.disabled = false;
      }
    }
  }, t("common.save"));

  const doneCnt = doneSessions().length;
  const progCnt = state.programs.filter(p => !p.archived).length;
  const exCnt = state.exercises.filter(e => !e.archived).length;

  const initials = (curName || curEmail).replace(/[^a-zA-Zа-яА-Я0-9]/g, "").slice(0, 2).toUpperCase() || "U";

  const content = h("div", { class: "stack", style: "gap:16px" },
    h("div", { class: "stg-profile-card", style: "cursor:default" },
      h("div", { class: "stg-profile-left" },
        h("div", { class: "stg-avatar" }, initials),
        h("div", { class: "stg-profile-info" },
          h("strong", { class: "stg-profile-name" }, curName || curEmail),
          h("small", { class: "stg-profile-email" }, curEmail)
        )
      )
    ),
    h("div", { class: "field" },
      h("span", {}, t("settings.editProfile")),
      nameInp
    ),
    saveBtn,
    h("div", { class: "stg-profile-stats-grid" },
      h("div", { class: "stg-stat-tile" },
        h("span", { class: "stg-stat-num" }, String(doneCnt)),
        h("span", { class: "stg-stat-lbl" }, t("progress.ovWorkouts"))
      ),
      h("div", { class: "stg-stat-tile" },
        h("span", { class: "stg-stat-num" }, String(progCnt)),
        h("span", { class: "stg-stat-lbl" }, t("nav.programs"))
      ),
      h("div", { class: "stg-stat-tile" },
        h("span", { class: "stg-stat-num" }, String(exCnt)),
        h("span", { class: "stg-stat-lbl" }, t("nav.exercises"))
      )
    )
  );

  prSheet = sheet(content, { title: t("settings.profileTitle") });
}

/** Модальное окно логирования веса тела */
export function openBodyweightSheet(onSave) {
  const currentKg = state.settings.bodyweightKg ?? (state.bodyweightLog[state.bodyweightLog.length - 1]?.weight ?? null);
  const unit = userUnit(), u = unitLabel(unit);

  const inp = h("input", {
    type: "text",
    inputmode: "decimal",
    autocomplete: "off",
    class: "auth-input",
    value: currentKg ? formatNum(fromKg(currentKg, unit), 1) : "",
    placeholder: unit === "lb" ? "160" : "75",
    onfocus: () => setTimeout(() => inp.select(), 0) // новый вес набирают поверх прежнего
  });

  let bwSheet = null;
  const saveBtn = h("button", {
    class: "btn primary",
    type: "button",
    onclick: () => {
      const kg = bodyweightToKg(parseNum(inp.value), unit);
      if (kg === null) {
        const [min, max] = bodyweightLimits(unit);
        haptic("error");
        toast(t("progress.bwInvalidToast", { min, max, u }));
        inp.focus();
        return;
      }
      logBodyweight(kg);
      haptic("success");
      toast(t("progress.bwSavedToast", { w: fmtWeight(kg) }));
      if (onSave) onSave();
      if (bwSheet) bwSheet.close();
    }
  }, t("settings.bodyweightSave"));

  const log = (state.bodyweightLog || []).slice(-8).reverse();
  const historyList = h("div", { class: "bw-history-list" },
    ...log.map(item => {
      return h("div", { class: "bw-history-row" },
        h("span", { class: "bw-history-date" }, fmtDate(item.t)),
        h("strong", { class: "bw-history-val" }, fmtWeight(item.weight))
      );
    })
  );

  const content = h("div", { class: "stack", style: "gap:16px" },
    h("p", { class: "muted", style: "margin:0;font-size:13px;" }, t("settings.bodyweightSub")),
    h("div", { class: "field" },
      h("span", {}, t("settings.bodyweightEnter") + ` (${u})`),
      inp
    ),
    saveBtn,
    log.length > 0 ? h("div", { class: "stack", style: "gap:8px;margin-top:8px;" },
      h("span", { class: "stg-category-title" }, t("settings.bodyweightHistory")),
      historyList
    ) : null
  );

  return bwSheet = sheet(content, { title: t("settings.bodyweightSheetTitle") });
}

export function openSettings() {
  const wrap = h("div", { class: "stack stg-wrap" });
  let sh = null;
  const openCategories = new Set();

  function renderContent() {
    clear(wrap);
    const st = state.settings;

    if (sh) {
      const h2 = sh.el.querySelector(".sheet-head h2");
      if (h2) h2.textContent = t("settings.title");
      const backBtn = sh.el.querySelector(".sheet-head .sheet-back-btn");
      if (backBtn) {
        backBtn.setAttribute("aria-label", t("common.back"));
        backBtn.setAttribute("title", t("common.back"));
      }
      sh.el.querySelector(".sheet")?.setAttribute("aria-label", t("settings.title"));
    }

    /* 1. Profile Card */
    const curUsername = state.user?.displayName || state.user?.email || "—";
    const initials = curUsername.replace(/[^a-zA-Zа-яА-Я0-9]/g, "").slice(0, 2).toUpperCase() || "U";
    const userEmail = state.user?.email || "";

    const profileCard = h("div", {
      class: "stg-profile-card",
      onclick: () => openProfileSheet(() => renderContent())
    },
      h("div", { class: "stg-profile-left" },
        h("div", { class: "stg-avatar" }, initials),
        h("div", { class: "stg-profile-info" },
          h("strong", { class: "stg-profile-name" }, curUsername),
          h("small", { class: "stg-profile-email" }, userEmail)
        )
      ),
      h("span", { class: "stg-chevron" }, icon("chevronRight", 18))
    );

    /* Helper: Accordion Category */
    function buildCategory(catId, title, cardContent) {
      const isOpen = openCategories.has(catId);
      const catEl = h("div", {
        class: "stg-category" + (isOpen ? "" : " collapsed"),
        dataset: { category: catId }
      });

      const chevron = h("span", { class: "stg-category-chevron" }, icon("chevronDown", 16));
      const headBtn = h("button", {
        type: "button",
        class: "stg-category-head",
        "aria-expanded": isOpen ? "true" : "false",
        onclick: () => {
          if (openCategories.has(catId)) {
            openCategories.delete(catId);
          } else {
            openCategories.add(catId);
          }
          const nowOpen = openCategories.has(catId);
          catEl.classList.toggle("collapsed", !nowOpen);
          headBtn.setAttribute("aria-expanded", nowOpen ? "true" : "false");
          haptic("light");
        }
      },
        h("span", { class: "stg-category-title" }, title),
        chevron
      );

      const inner = h("div", { class: "stg-category-inner" }, cardContent);
      const body = h("div", { class: "stg-category-body" }, inner);

      catEl.append(headBtn, body);
      return catEl;
    }

    /* Helper: Row components */
    const row = (title, sub, rightEl, onclick = null, isDanger = false) => {
      const content = [
        h("div", { class: "stg-row-left" },
          h("span", { class: "stg-row-title" + (isDanger ? " danger" : "") }, title),
          sub ? h("small", { class: "stg-row-sub" }, sub) : null
        ),
        h("div", { class: "stg-row-right" }, rightEl)
      ];
      if (onclick) {
        return h("button", {
          type: "button",
          class: "stg-row tappable",
          onclick
        }, ...content);
      }
      return h("div", { class: "stg-row" }, ...content);
    };

    const segControl = (options, curVal, onChange) => {
      const seg = h("div", { class: "stg-seg-control" });
      options.forEach(([val, label]) => {
        const active = String(curVal) === String(val);
        const btn = h("button", {
          type: "button",
          class: "stg-seg-btn" + (active ? " active" : ""),
          onclick: () => {
            if (active) return;
            onChange(val);
          }
        }, label);
        seg.append(btn);
      });
      return seg;
    };

    const iosSwitch = (checked, onChange) => {
      const inp = h("input", { type: "checkbox", class: "ios-switch", checked: !!checked });
      inp.addEventListener("change", () => onChange(inp.checked));
      return inp;
    };

    const stepper = (valSec, onChange) => {
      const valEl = h("span", { class: "stg-step-val" }, fmtRest(valSec));
      const minusBtn = h("button", {
        type: "button",
        class: "stg-step-btn",
        onclick: () => {
          const next = Math.max(15, (Number(state.settings.restSec) || 210) - 15);
          onChange(next);
        }
      }, icon("minus", 14));
      const plusBtn = h("button", {
        type: "button",
        class: "stg-step-btn",
        onclick: () => {
          const next = Math.min(600, (Number(state.settings.restSec) || 210) + 15);
          onChange(next);
        }
      }, icon("plus", 14));

      return h("div", { class: "stg-stepper" }, minusBtn, valEl, plusBtn);
    };

    /* Category 1: ВНЕШНИЙ ВИД */
    const appearanceCard = h("div", { class: "stg-card" },
      row(
        t("settings.theme"),
        null,
        segControl([
          ["system", t("settings.themeSystem")],
          ["light", t("settings.themeLight")],
          ["dark", t("settings.themeDark")]
        ], st.theme, v => {
          updateSettings({ theme: v });
          applyTheme();
          renderContent();
        })
      ),
      row(
        t("settings.lang"),
        null,
        segControl([
          ["ru", "RU"],
          ["en", "EN"]
        ], getLang(), v => {
          updateSettings({ lang: v });
          renderContent();
        })
      )
    );

    /* Category 2: ТРЕНИРОВКА */
    const isKg = (st.defaultUnit || "kg") === "kg";
    const progressionSteps = isKg
      ? [[1.25, fmtNum(1.25)], [2.5, fmtNum(2.5)], [5, "5"]]
      : [[2.5, fmtNum(2.5)], [5, "5"], [10, "10"]];
    const curStep = isKg ? Number(st.stepKg || 2.5) : Number(st.stepLb || 5);

    const workoutCard = h("div", { class: "stg-card" },
      row(
        t("settings.defaultUnits"),
        t("settings.defaultUnitsSub"),
        segControl([
          ["kg", unitLabel("kg")],
          ["lb", "lb"]
        ], st.defaultUnit || "kg", v => {
          updateSettings({ defaultUnit: v });
          renderContent();
        })
      ),
      row(
        t("settings.restSec"),
        null,
        stepper(st.restSec || 210, sec => {
          updateSettings({ restSec: sec });
          renderContent();
        })
      ),
      row(
        t("settings.progressionStep"),
        null,
        segControl(progressionSteps, curStep, val => {
          if (isKg) updateSettings({ stepKg: val });
          else updateSettings({ stepLb: val });
          renderContent();
        })
      ),
      row(
        t("settings.autoStartRest"),
        t("settings.autoStartRestSub"),
        iosSwitch(st.autoStartRest !== false, checked => {
          updateSettings({ autoStartRest: checked });
        })
      ),
      row(
        t("settings.vibration"),
        null,
        iosSwitch(st.vibration !== false, checked => {
          updateSettings({ vibration: checked });
          if (checked) haptic("medium");
        })
      ),
      row(
        t("settings.sound"),
        null,
        iosSwitch(st.sound !== false, checked => {
          updateSettings({ sound: checked });
        })
      ),
      row(
        t("settings.notifications"),
        t("settings.notificationsSub"),
        iosSwitch(st.notifications !== false, checked => {
          updateSettings({ notifications: checked });
          if (checked) window.FitnessRest?.ask(); // разрешение Android: в APK его спрашивает само приложение
        })
      )
    );

    /* Category 3: ПОКАЗАТЕЛИ ТЕЛА */
    const currentKg = state.settings.bodyweightKg ?? (state.bodyweightLog[state.bodyweightLog.length - 1]?.weight ?? null);
    const displayWeight = currentKg ? fmtWeight(currentKg) : "—";

    const bodyCard = h("div", { class: "stg-card" },
      row(
        t("settings.bodyweight"),
        t("settings.bodyweightSub"),
        h("div", { class: "row gap" },
          h("strong", { class: "stg-row-val" }, displayWeight),
          h("span", { class: "stg-chevron" }, icon("chevronRight", 18))
        ),
        () => openBodyweightSheet(() => renderContent())
      ),
      watchAvailable() ? row(
        t("watch.title"),
        t("watch.sub"),
        iosSwitch(watchOn(), async checked => {
          if (!checked) return turnWatchOff();
          const on = await turnWatchOn();
          toast(t(on ? "watch.on" : "watch.denied"));
          if (!on) renderContent();
        })
      ) : null
    );

    /* Category 4: ДАННЫЕ */
    const pCount = pendingCount();
    const isPending = pCount > 0;
    const syncDot = h("span", { class: "stg-status-dot " + (isPending ? "pending" : "synced") });
    const syncRowLeft = h("div", { class: "stg-row-left" },
      h("div", { class: "row gap", style: "gap:6px; min-width: 0;" },
        syncDot,
        h("span", { class: "stg-row-title" },
          isPending ? t("settings.queuePending", { n: pCount, w: "" }) : t("settings.queueSynced")
        )
      ),
      h("small", { class: "stg-row-sub" },
        isPending ? t("settings.queuePendingSub") : t("settings.queueSyncedSub")
      )
    );

    const syncIcon = icon("refresh", 18);
    const syncBtn = h("button", {
      type: "button",
      class: "stg-sync-btn",
      "aria-label": t("settings.syncBtn"),
      title: t("settings.syncBtn"),
      onclick: async e => {
        e.stopPropagation();
        if (syncBtn.disabled) return;
        syncBtn.disabled = true;
        syncIcon.classList.add("spinning");
        try {
          flushOfflineQueue();
          if (!await waitForSync(5000) || !navigator.onLine || state.sync.error) {
            toast(t("app.syncStatusPending"));
            renderContent();
            return;
          }
          haptic("success");
          toast(t("settings.syncDone"));
        } catch { /* ignore */ }
        renderContent();
      }
    }, syncIcon);

    const dataCard = h("div", { class: "stg-card" },
      h("div", { class: "stg-row" },
        syncRowLeft,
        h("div", { class: "stg-row-right" }, syncBtn)
      ),
      row(
        t("settings.exportCsvBtn"),
        t("settings.exportCsvSub"),
        h("span", { class: "stg-chevron" }, icon("chevronRight", 18)),
        () => saveCsv(t("settings.csvExportedToast"))
      ),
      row(
        t("settings.exportJsonBtn"),
        t("settings.exportJsonSub"),
        h("span", { class: "stg-chevron" }, icon("chevronRight", 18)),
        () => saveJson(undefined, `fitness-backup-${curUsername.replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 40)}-${new Date().toISOString().slice(0, 10)}.json`)
      ),
      row(recoveryTitle(), recoverySub(), h("span", { class: "stg-chevron" }, icon("chevronRight", 18)), openRecovery)
    );

    /* Category 5: ПРИЛОЖЕНИЕ */
    const installed = isStandalone();
    const appCard = h("div", { class: "stg-card" },
      row(
        t("settings.installTitle"),
        t("settings.installSub"),
        installed
          ? h("span", { class: "stg-installed-badge" }, icon("check", 14), t("settings.installedBadge"))
          : h("button", {
            type: "button",
            class: "btn-pill-solid",
            onclick: e => { e.stopPropagation(); promptPwaInstall(); }
          }, t("settings.installBtn")),
        installed ? null : () => promptPwaInstall()
      ),
      row(
        t("settings.version"),
        null,
        h("span", { class: "stg-version-badge" }, APP_VERSION)
      )
    );

    /* Category 6: АККАУНТ */
    const accountCard = h("div", { class: "stg-card" },
      row(
        t("settings.changePassword"),
        t("settings.changePasswordSub"),
        h("span", { class: "stg-chevron" }, icon("chevronRight", 18)),
        () => changePassword()
      ),
      row(
        t("settings.logout"),
        null,
        h("span", { class: "stg-chevron" }, icon("chevronRight", 18)),
        async () => {
          if (!(await confirmDialog(t("settings.logoutConfirm", { user: curUsername }), { ok: t("settings.logoutOk") }))) return;
          if (pendingCount() > 0) {
            if (await confirmDialog(t("settings.logoutPendingWarn", { n: pendingCount() }), { ok: t("settings.logoutWait") })) {
              toast(t("settings.logoutWaiting"));
              await waitForSync(10000);
            }
            if (pendingCount() > 0 && !(await confirmDialog(t("settings.logoutStillPending", { n: pendingCount() }), { ok: t("settings.logoutAnyway"), danger: true }))) return;
          }
          if (sh) sh.close();
          try { await logoutProfile(); } catch (e) { toast(authErrorMessage(e)); }
        }
      ),
      row(
        t("settings.deleteAccount"),
        t("settings.deleteAccountSub"),
        h("span", { class: "stg-chevron danger" }, icon("chevronRight", 18)),
        () => openDeleteAccount(),
        true
      )
    );

    /* Сборка экрана */
    const F = foodStrings();
    const goTo = (title, sub, page, from) => row(title, sub, h("span", { class: "stg-chevron" }, icon("chevronRight", 18)), () => { openPage(page, from); sh.close(); });
    // Тестовая страница открывается каждый день, поэтому стоит вне сворачиваемых разделов. Видна тем, кому её открыл владелец.
    const foodCard = food.foodOpen?.() === false ? [] : [h("div", { class: "stg-card" }, goTo(F.menuTitle, F.menuSub, "food"),
      food.access.admin ? goTo(F.adminTitle, F.adminSub, "admin", "settings") : null)];
    wrap.append(
      profileCard,
      ...foodCard,
      buildCategory("appearance", t("settings.appearanceGroup"), appearanceCard),
      buildCategory("workout", t("settings.workoutGroup"), workoutCard),
      buildCategory("body", t("settings.bodyMetricsGroup"), bodyCard),
      buildCategory("data", t("settings.dataGroup"), dataCard),
      buildCategory("app", t("settings.appGroup"), appCard),
      buildCategory("account", t("settings.accountGroup"), accountCard)
    );
  }

  renderContent();
  sh = sheet(wrap, { title: t("settings.title"), full: true, backBtn: true });
}
