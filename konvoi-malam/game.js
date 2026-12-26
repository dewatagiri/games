(function () {
  const DATA = window.GAME_DATA;
  const SAVE_KEY = "konvoi_malam_save_v1";
  const CODEX_KEY = "konvoi_malam_codex_v1";
  const A2HS_OFF_KEY = "konvoi_malam_a2hs_off";
  const APP_URL = "https://dewatagiri.github.io/games/konvoi-malam/";

  let lang = "ms";
  let selectedRoute = "borneo";
  let selectedDiff = "intermediate";
  let state = null;
  let unlockedCodex = loadCodex();
  let deferredInstallPrompt = null;

  // Live car cockpit driving controls
  const drive = {
    gas: false,
    brake: false,
    left: false,
    right: false,
    dragSteer: 0,
    steerMode: "semi", // 'semi' (human steer + no crash) | 'auto' (full auto) | 'manual' (full manual)
    cruiseSpeed: null, // set on long-press release of Minyak; cleared on tap or brake
    gasDownAt: 0,
    lastGasTapAt: 0,
    wipers: true,
    cabin: false,
    mirror: false,
    hazard: false,
    speed: 0,      // km/h
    steerVal: 0,   // -1..1
    legProgress: 0 // 0..100 toward next checkpoint
  };

  const $ = (id) => document.getElementById(id);

  function t(key) {
    return (DATA.i18n[lang] && DATA.i18n[lang][key]) || key;
  }

  function loc(obj) {
    if (!obj) return "";
    if (typeof obj === "string") return obj;
    return obj[lang] || obj.ms || obj.en || "";
  }

  function loadCodex() {
    try {
      return new Set(JSON.parse(localStorage.getItem(CODEX_KEY) || "[]"));
    } catch {
      return new Set();
    }
  }

  function unlockCodex(id) {
    if (!id || unlockedCodex.has(id)) return;
    unlockedCodex.add(id);
    try {
      localStorage.setItem(CODEX_KEY, JSON.stringify([...unlockedCodex]));
    } catch {}
  }

  function saveState() {
    if (!state) return;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state));
    } catch {}
  }

  function clearSave() {
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch {}
  }

  function loadSave() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  function applyTheme(routeId) {
    const route = DATA.routes[routeId];
    document.documentElement.setAttribute("data-theme", route.theme);
    $("brandSub").textContent = loc(route.brandSub);
    $("ledText").textContent = loc(route.ledBanner);
    window.SceneRenderer.setTheme(route.theme);
    window.SoundEngine.setTheme(route.theme);
  }

  function applyI18n() {
    document.documentElement.lang = lang;
    $("btnLang").textContent = lang === "ms" ? "BM" : "EN";
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (DATA.i18n[lang][key]) el.textContent = DATA.i18n[lang][key];
    });
    const audioSpan = $("btnAudio").querySelector("span");
    if (audioSpan) {
      audioSpan.textContent = window.SoundEngine.isEnabled() ? t("audioOn") : t("audioOff");
    }
    applyTheme(state ? state.routeId : selectedRoute);
    renderHowModal();
    if (state && !$("screenPlay").classList.contains("hidden")) {
      renderPlayHUD();
      renderCurrentPhase();
    }
  }

  function showScreen(screenId) {
    ["screenTitle", "screenPlay", "screenEnd"].forEach((id) => {
      $(id).classList.toggle("hidden", id !== screenId);
    });
    const isPlay = screenId === "screenPlay";
    if (!isPlay) {
      if ($("checkpointBackdrop")) $("checkpointBackdrop").classList.add("hidden");
      if ($("eventCard")) $("eventCard").classList.remove("checkpoint-popup");
    }
    $("telemetryStrip").classList.toggle("hidden", !isPlay);
    if ($("btnStagePassengers")) $("btnStagePassengers").classList.toggle("hidden", !isPlay);
    const stageWrap = document.querySelector(".stage-wrap");
    if (stageWrap) {
      stageWrap.classList.toggle("playing-stage", isPlay);
      // Let canvas resize to taller PC cockpit windshield
      requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    }
  }

  function resetDriveControlsForLeg(keepMode) {
    drive.gas = false;
    drive.brake = false;
    drive.left = false;
    drive.right = false;
    drive.dragSteer = 0;
    drive.wasLockedOnDown = false;
    drive.speed = 0;
    drive.steerVal = 0;
    drive.legProgress = 0;
    drive.cruiseSpeed = null;
    if (!keepMode) drive.steerMode = "semi";
    if ($("btnPedalGas")) $("btnPedalGas").classList.remove("pressed", "locked");
    if ($("btnPedalBrake")) $("btnPedalBrake").classList.remove("pressed");
    if ($("btnSteerLeft")) $("btnSteerLeft").classList.remove("pressed");
    if ($("btnSteerRight")) $("btnSteerRight").classList.remove("pressed");
    window.SceneRenderer.setDriveInput(0, 0);
    if (state) {
      const route = DATA.routes[state.routeId];
      const fromStop = route.stops[Math.min(state.legIndex, route.stops.length - 1)];
      const toStop = route.stops[Math.min(state.legIndex + 1, route.stops.length - 1)];
      if ($("barDrive")) $("barDrive").style.width = "0%";
      if ($("drivePct")) $("drivePct").textContent = `${fromStop.km} / ${toStop.km} km`;
      if ($("driveStatusText")) {
        $("driveStatusText").textContent = lang === "ms"
          ? `${fromStop.name} → ${toStop.name} · Tekan Minyak (W) atau Full Auto`
          : `${fromStop.name} → ${toStop.name} · Hold Gas (W) or switch to Full Auto`;
      }
    }
  }

  function setSteerMode(mode, notify) {
    if (!["semi", "auto", "manual"].includes(mode)) return;
    drive.steerMode = mode;
    if (mode !== "auto") {
      // Keep manual/semi speed control clean
    }
    syncSteerModeUI();
    if (notify) {
      const msg = mode === "semi"
        ? (lang === "ms" ? "🛡️ Mod Semi-Auto: Anda kawal stereng, bantuan elak kemalangan aktif." : "🛡️ Semi-Auto: You steer, active crash-avoidance guard ON.")
        : mode === "auto"
          ? (lang === "ms" ? "🤖 Mod Full Auto: Kenderaan memandu & mengelak halangan secara automatik." : "🤖 Full Auto: Vehicle drives & dodges hazards automatically.")
          : (lang === "ms" ? "🎮 Mod Manual Penuh: Kawalan stereng & perlanggaran 100% manual." : "🎮 Full Manual: 100% manual steering & full collision physics.");
      showToast(msg);
    }
  }

  function syncSteerModeUI() {
    document.querySelectorAll("#steerModeBar .mode-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === drive.steerMode);
    });
    if ($("swAuto")) {
      $("swAuto").classList.toggle("active", drive.steerMode === "auto");
    }
    if ($("swAutoLbl")) {
      $("swAutoLbl").textContent = drive.steerMode === "auto" ? "Full Auto" : drive.steerMode === "manual" ? "Manual" : "Semi-Auto";
    }
  }

  function nudgeToCheckpointCard() {
    if (!state) return;
    const route = DATA.routes[state.routeId];
    const stop = route.stops[Math.min(state.legIndex + 1, route.stops.length - 1)];
    showToast(lang === "ms"
      ? `⏸️ Berhenti di ${stop.name} — selesaikan kad kejadian di bawah untuk terus memandu.`
      : `⏸️ Stopped at ${stop.name} — complete the checkpoint card below to keep driving.`);
    const card = $("eventCard");
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.classList.remove("attention-pulse");
      void card.offsetWidth;
      card.classList.add("attention-pulse");
    }
  }

  function createNewRun(routeId, diffId) {
    const diff = DATA.difficulties[diffId];
    const route = DATA.routes[routeId];
    const encounterOrder = route.encounters.map((e) => e.id);
    const passengerOrder = route.passengers.map((p) => p.id);

    state = {
      routeId,
      diffId,
      legIndex: 0,
      phase: "driving", // driving -> encounter -> inspection -> pitstop -> next leg
      fuel: diff.startFuel,
      hull: diff.startHull,
      sanity: diff.startSanity,
      money: diff.startMoney,
      score: 0,
      lights: "low",
      stationId: "era",
      items: diffId === "beginner" ? { kopi: 1 } : {},
      passengers: seedInitialPassengers(routeId),
      cabinGhosts: [], // up to 2 random ghosts hiding among passengers!
      anomaliesAvoided: 0,
      anomaliesBoarded: 0,
      encounterCursor: 0,
      passengerCursor: 0,
      encounterOrder,
      passengerOrder,
      outcomePending: null,
      ended: false
    };

    resetDriveControlsForLeg(false);
    window.SceneRenderer.resetRoad();
    window.SceneRenderer.setPassengers(0);
    window.SceneRenderer.setLights(state.lights);
    window.SceneRenderer.setWipers(drive.wipers);
    window.SceneRenderer.setCabinLight(drive.cabin);
    window.SceneRenderer.setMirrorFocus(drive.mirror);
    window.SceneRenderer.setHazard(drive.hazard);

    applyTheme(routeId);
    maybeSpawnCabinGhost();
    saveState();
    showScreen("screenPlay");
    renderPlayHUD();
    renderCurrentPhase();
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, Math.round(v)));
  }

  function renderPlayHUD() {
    const route = DATA.routes[state.routeId];
    const diff = DATA.difficulties[state.diffId];
    const stop = route.stops[Math.min(state.legIndex, route.stops.length - 1)];

    $("valFuel").textContent = `${state.fuel}%`;
    $("valHull").textContent = `${state.hull}%`;
    $("valSanity").textContent = `${state.sanity}%`;
    $("valFuel").parentElement.classList.toggle("low", state.fuel <= 25);
    $("valHull").parentElement.classList.toggle("low", state.hull <= 30);
    $("valSanity").parentElement.classList.toggle("low", state.sanity <= 30);
    $("valMoney").textContent = `RM ${state.money}`;
    $("valDiffBadge").textContent = loc(diff.label);
    $("valScore").textContent = `${Math.round(state.score * diff.scoreMult)} pts`;

    const fromStop = route.stops[Math.min(state.legIndex, route.stops.length - 1)];
    const toStop = route.stops[Math.min(state.legIndex + 1, route.stops.length - 1)];
    const liveKm = Math.round(fromStop.km + (toStop.km - fromStop.km) * (drive.legProgress / 100));

    const activeStation = DATA.fmStations.find((st) => st.id === (state.stationId || "era")) || DATA.fmStations[0];
    $("teleLeg").textContent = `${Math.min(state.legIndex + 1, route.stops.length)} / ${route.stops.length}`;
    $("teleDist").textContent = `${liveKm} / ${route.totalKm} km`;
    $("teleWeather").textContent = loc(stop.weather);
    $("teleRadio").textContent = window.SoundEngine.isRadioOn() ? activeStation.name : `${activeStation.freq} OFF`;

    // Stepper
    $("routeStepper").innerHTML = route.stops
      .map((s, idx) => {
        const cls = idx < state.legIndex ? "done" : idx === state.legIndex ? "current" : "";
        return `<div class="step-node ${cls}"><span>${idx < state.legIndex ? "✓" : idx + 1}</span><span>${s.name}</span></div>`;
      })
      .join("");

    // Sync car switches
    $("swLights").classList.toggle("active", state.lights === "fog");
    $("swLightsLbl").textContent = state.lights === "fog" ? t("lightFog") : t("lightLow");
    $("swWipers").classList.toggle("active", drive.wipers);
    $("swCabin").classList.toggle("active", drive.cabin);
    $("swMirror").classList.toggle("active", drive.mirror);
    $("swHazard").classList.toggle("active", drive.hazard);
    syncSteerModeUI();
    const ghostCount = (state.cabinGhosts || []).length;
    if ($("swRadio")) $("swRadio").classList.toggle("active", window.SoundEngine.isRadioOn());
    if ($("swPassengers")) $("swPassengers").classList.toggle("alert-pulse", ghostCount > 0);
    if ($("btnStagePassengers")) $("btnStagePassengers").classList.toggle("alert-pulse", ghostCount > 0);
    if ($("stagePaxCount")) $("stagePaxCount").textContent = String(state.passengers.length + ghostCount);
    window.SceneRenderer.setPassengers(state.passengers.length + ghostCount);

    // FM Radio UI
    renderFmRadio();

    // Inventory
    const invEntries = Object.entries(state.items).filter(([, qty]) => qty > 0);
    if (!invEntries.length) {
      $("inventoryList").innerHTML = `<p class="empty-note">${t("emptySupplies")}</p>`;
    } else {
      $("inventoryList").innerHTML = invEntries
        .map(([id, qty]) => {
          const item = DATA.items[id];
          const btn = item.passive
            ? `<span class="choice-cost">✓</span>`
            : `<button class="inv-use" data-use="${id}">${t("useBtn")}</button>`;
          return `<div class="inv-item"><span>${item.icon} ${loc(item.name)} ×${qty}</span>${btn}</div>`;
        })
        .join("");
    }

    // Passenger manifest (shows destination stop so you see who disembarks where!)
    $("manifestCount").textContent = `${state.passengers.length}/8`;
    if (!state.passengers.length) {
      $("manifestList").innerHTML = `<p class="empty-note">${t("emptyManifest")}</p>`;
    } else {
      $("manifestList").innerHTML = state.passengers
        .map((p) => `<div class="man-item"><span>${p.name} <small style="color:var(--muted)">→ ${p.dest || ""}</small></span><span class="choice-cost">${p.ticket}</span></div>`)
        .join("");
    }
  }

  function generateRandomPassenger(routeId, legIndex) {
    const route = DATA.routes[routeId];
    const pool = DATA.randomPassengerPool[routeId];
    const remainingStops = route.stops.slice(Math.min(legIndex + 1, route.stops.length - 1));
    const currentStopName = route.stops[Math.min(legIndex, route.stops.length - 1)].name;
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

    const anomalyChance = state.diffId === "advanced" ? 0.45 : state.diffId === "beginner" ? 0.32 : 0.38;
    const isAnomaly = Math.random() < anomalyChance;

    if (isAnomaly) {
      const dest = pick(pool.anomalyOrigins);
      return {
        id: "rnd_a_" + Date.now(),
        codexId: routeId === "borneo" ? "kampung_hilang" : "tiket_1977",
        isAnomaly: true,
        name: pick(pool.anomalyNames),
        origin: currentStopName,
        dest,
        ticket: Math.random() < 0.5 ? "XX-000 (Basah)" : "77-OLD",
        watch: "02:14 MYT (Terhenti)",
        luggage: pick(pool.anomalyLuggage),
        quote: pick(pool.anomalyQuotes),
        hint: {
          ms: `Petunjuk Beginner: AMARAN ANOMALI! Kod tiket bukan '${pool.prefix}', jam terhenti 02:14.`,
          en: `Beginner Hint: ANOMALY ALERT! Ticket lacks '${pool.prefix}' prefix and watch is frozen at 02:14.`
        },
        fare: 85 + Math.floor(Math.random() * 25),
        trapText: {
          ms: "Sebaik pintu ditutup, cermin belakang berkabus beku dan radio mendesir kuat! Penumpang itu lesap tanpa jejak di selekoh hadapan.",
          en: "Once the doors lock, the rearview mirror frosts over and static spikes! The passenger vanishes without a trace at the next bend."
        },
        avoidText: {
          ms: "Anda mengunci pintu dan terus memandu. Di cermin sisi, bayangnya melarut ke dalam kabus. Deduksi tepat!",
          en: "You keep the doors locked and roll on. In your mirror, their figure dissolves into the mist. Sharp deduction!"
        }
      };
    }

    const destStop = pick(remainingStops);
    const num = 100 + Math.floor(Math.random() * 890);
    const hr = String(2 + Math.floor(legIndex / 2)).padStart(2, "0");
    const mn = String(18 + Math.floor(Math.random() * 39)).padStart(2, "0");
    const fare = 45 + Math.floor(Math.random() * 40);
    const name = pick(pool.names);

    return {
      id: "rnd_g_" + Date.now(),
      codexId: routeId === "borneo" ? "tamu_pedagang" : "pemandu_lori",
      isAnomaly: false,
      name,
      origin: currentStopName,
      dest: destStop.name,
      ticket: `${pool.prefix}${num}`,
      watch: `${hr}:${mn} MYT`,
      luggage: pick(pool.luggage),
      quote: pick(pool.quotes),
      hint: {
        ms: `Petunjuk Beginner: Kod tiket '${pool.prefix}${num}' sah, jam bergerak normal, destinasi ${destStop.name} dalam laluan.`,
        en: `Beginner Hint: Ticket '${pool.prefix}${num}' is valid, watch runs normally, destination ${destStop.name} is on route.`
      },
      fare,
      goodText: {
        ms: `${name} naik dengan sopan menuju ${destStop.name} dan membayar tambang RM${fare}.`,
        en: `${name} boards politely heading to ${destStop.name} and pays RM${fare} fare.`
      }
    };
  }

  function processDisembarking(stopName) {
    if (!state || !state.passengers.length) return "";
    const leaving = [];
    const staying = [];
    state.passengers.forEach((p) => {
      if (p.dest === stopName || Math.random() < 0.35) {
        leaving.push(p);
      } else {
        staying.push(p);
      }
    });
    if (!leaving.length) return "";
    state.passengers = staying;
    const tipTotal = leaving.length * 25;
    state.money += tipTotal;
    state.score += leaving.length * 50;
    const names = leaving.map((p) => p.name).join(", ");
    const label = lang === "ms"
      ? `🚶 Turun di ${stopName}: ${names}`
      : `🚶 Disembarking at ${stopName}: ${names}`;
    window.SceneRenderer.triggerBoardingAnim("disembark", leaving.map((p) => p.name), label);
    showToast(lang === "ms"
      ? `🚶 Turun di ${stopName}: ${names} (+RM ${tipTotal})`
      : `🚶 Disembarked at ${stopName}: ${names} (+RM ${tipTotal})`);
    return lang === "ms"
      ? `🚶 Penumpang turun di ${stopName}: ${names} (Tip +RM ${tipTotal}).\n\n`
      : `🚶 Disembarked at ${stopName}: ${names} (Tip +RM ${tipTotal}).\n\n`;
  }

  function renderFmRadio() {
    if (!state) return;
    const route = DATA.routes[state.routeId];
    const stop = route.stops[Math.min(state.legIndex, route.stops.length - 1)];
    const stId = state.stationId || "era";
    const st = DATA.fmStations.find((x) => x.id === stId) || DATA.fmStations[0];
    const on = window.SoundEngine.isRadioOn();
    const status = window.SoundEngine.getRadioStatus();

    $("btnRadioPower").textContent = on ? (status === "connecting" ? "..." : "LIVE") : "OFF";
    $("btnRadioPower").classList.toggle("on", on);
    $("btnRadioPower").setAttribute("aria-pressed", String(on));
    $("fmEq").classList.toggle("playing", on && status === "live");
    $("radioStationLabel").textContent = st.name;
    $("radioTagline").textContent = st.tagline;

    $("fmPresets").innerHTML = DATA.fmStations
      .map((item) => `
        <button class="fm-preset-btn ${item.id === stId ? "active" : ""}" data-station="${item.id}">
          <strong>${item.name}</strong>
          <span class="fm-preset-lang">${item.langTag}</span>
        </button>
      `)
      .join("");

    if (on || status === "error") {
      const statusLine = status === "connecting"
        ? (lang === "ms" ? "⏳ Menyambung ke siaran langsung FM Malaysia..." : "⏳ Connecting to live Malaysian FM stream...")
        : status === "error"
          ? (lang === "ms" ? "⚠️ Siaran tersekat oleh pelayar/rangkaian — cuba stesen FM lain di atas." + ` (${window.SoundEngine.getRadioError()})` : "⚠️ Stream blocked by network/browser — try another FM station above." + ` (${window.SoundEngine.getRadioError()})`)
          : loc(st.chatter);
      $("radioReadout").textContent = `${statusLine}\n📡 ${loc(stop.radioMsg)}`;
      $("radioReadout").style.color = status === "error" ? "var(--warn)" : "var(--good)";
    } else {
      $("radioReadout").textContent = lang === "ms"
        ? "Radio FM dimatikan. Tekan LIVE atau pilih stesen sebenar (ERA, SURIA, GEGAR, HITZ, FLY FM) untuk dengar siaran langsung."
        : "FM Radio is OFF. Tap LIVE or pick any real Malaysian station (ERA, SURIA, GEGAR, HITZ, FLY FM) to stream live.";
      $("radioReadout").style.color = "var(--muted)";
    }
  }

  function renderCurrentPhase() {
    const route = DATA.routes[state.routeId];
    const diff = DATA.difficulties[state.diffId];
    const fromStop = route.stops[state.legIndex];
    const toStop = route.stops[Math.min(state.legIndex + 1, route.stops.length - 1)];

    const isCheckpoint = state.phase !== "driving";
    $("eventCard").classList.toggle("checkpoint-popup", isCheckpoint);
    if ($("checkpointBackdrop")) $("checkpointBackdrop").classList.toggle("hidden", !isCheckpoint);
    if ($("btnSkipStop")) {
      $("btnSkipStop").classList.toggle("hidden", !isCheckpoint);
      $("btnSkipStop").innerHTML = lang === "ms" ? "⏩ Terus Memandu" : "⏩ Skip Stop &amp; Drive";
    }

    $("eventLoc").textContent = `${fromStop.name} → ${toStop.name}`;
    $("dossierBox").classList.add("hidden");
    $("hintBanner").classList.add("hidden");
    $("outcomeBox").classList.add("hidden");
    $("choicesList").classList.remove("hidden");

    if (state.phase === "driving") {
      $("eventTag").textContent = lang === "ms" ? "MEMANDU · KAWALAN STERENG" : "DRIVING · STEERING ACTIVE";
      $("eventTitle").textContent = lang === "ms"
        ? `Memandu: ${fromStop.name} → ${toStop.name}`
        : `Driving: ${fromStop.name} → ${toStop.name}`;
      $("eventBody").textContent = lang === "ms"
        ? "Tahan pedal Minyak (W) atau tekan Auto untuk memandu. Pusing Stereng (A / D atau seret stereng) untuk mengelak lubang & dahan di jalan berkabus!"
        : "Hold Gas (W) or tap Auto to drive. Turn the Steering Wheel (A / D or drag wheel) to dodge potholes & branches on the misty road!";
      $("choicesList").innerHTML = `
        <button class="choice-btn" id="btnSkipDrive">
          <div class="choice-main">
            <strong>${lang === "ms" ? "Terus ke Hentian Seterusnya (Langkau Pandu)" : "Fast-Forward to Next Event"}</strong>
            <span>${lang === "ms" ? "Atau teruskan memandu menggunakan stereng & pedal di atas." : "Or keep steering with the wheel & pedals above."}</span>
          </div>
          <span class="choice-cost">→</span>
        </button>
      `;
      $("btnSkipDrive").addEventListener("click", () => {
        drive.legProgress = 100;
        drive.speed = 0;
        drive.gas = false;
        drive.brake = false;
        drive.cruiseSpeed = null;
        $("btnPedalGas").classList.remove("pressed", "locked");
        $("btnPedalBrake").classList.remove("pressed");
        state.phase = "encounter";
        saveState();
        renderPlayHUD();
        renderCurrentPhase();
      });
    } else if (state.phase === "encounter") {
      const encId = state.encounterOrder[state.encounterCursor % state.encounterOrder.length];
      const enc = route.encounters.find((e) => e.id === encId);
      unlockCodex(enc.codexId);

      $("eventTag").textContent = t(enc.tag);
      $("eventTitle").textContent = loc(enc.title);
      $("eventBody").textContent = loc(enc.body);

      if (diff.showHints && enc.hint) {
        $("hintBanner").textContent = loc(enc.hint);
        $("hintBanner").classList.remove("hidden");
      }

      $("choicesList").innerHTML = enc.choices
        .map((c, idx) => {
          const missing = c.requiresItem && !(state.items[c.requiresItem] > 0);
          return `
            <button class="choice-btn" data-choice="${idx}" ${missing ? "disabled" : ""}>
              <div class="choice-main">
                <strong>${loc(c.label)}</strong>
                <span>${loc(c.sub)}</span>
              </div>
              <span class="choice-cost">${c.costLabel || ""}</span>
            </button>
          `;
        })
        .join("");

      $("choicesList").querySelectorAll(".choice-btn").forEach((btn) => {
        btn.addEventListener("click", () => resolveEncounterChoice(enc, Number(btn.dataset.choice)));
      });
    } else if (state.phase === "inspection") {
      // Disembark any passengers arriving at this stop, then generate a fresh random passenger wanting to board!
      const disembarkNote = processDisembarking(toStop.name);
      const p = generateRandomPassenger(state.routeId, state.legIndex);
      unlockCodex(p.codexId);

      $("eventTag").textContent = t("tagInspection");
      $("eventTitle").textContent = lang === "ms"
        ? `Penumpang Menahan di ${toStop.name}: ${p.name}`
        : `Passenger Boarding at ${toStop.name}: ${p.name}`;
      $("eventBody").textContent = disembarkNote + (lang === "ms"
        ? "Periksa tiket, jam tangan, dan barangan penumpang sebelum membuka pintu. Anda boleh memuatkan sehingga 4 penumpang."
        : "Inspect ticket code, watch time, and luggage before unlocking the doors. You can carry up to 4 passengers.");

      $("dossierBox").classList.remove("hidden");
      $("dossierBox").innerHTML = `
        <div class="dossier-grid">
          <div class="dossier-field"><span>${lang === "ms" ? "Nama" : "Name"}</span><strong>${p.name}</strong></div>
          <div class="dossier-field"><span>${lang === "ms" ? "Kod Tiket" : "Ticket Code"}</span><strong>${p.ticket}</strong></div>
          <div class="dossier-field"><span>${lang === "ms" ? "Asal → Destinasi" : "Origin → Dest"}</span><strong>${p.origin} → ${p.dest}</strong></div>
          <div class="dossier-field"><span>${lang === "ms" ? "Jam Tangan" : "Wristwatch"}</span><strong>${p.watch}</strong></div>
          <div class="dossier-field" style="grid-column: 1 / -1"><span>${lang === "ms" ? "Bagasi" : "Luggage"}</span><strong>${loc(p.luggage)}</strong></div>
        </div>
        <div class="dossier-quote">${loc(p.quote)}</div>
      `;

      if (diff.showHints && p.hint) {
        $("hintBanner").textContent = loc(p.hint);
        $("hintBanner").classList.remove("hidden");
      }

      const full = state.passengers.length >= 8;
      $("choicesList").innerHTML = `
        <button class="choice-btn" data-vet="board" ${full ? "disabled" : ""}>
          <div class="choice-main">
            <strong>${full ? (lang === "ms" ? "Kabin Penuh (8/8 Penumpang)" : "Cabin Full (8/8 Passengers)") : (lang === "ms" ? "Benarkan Naik & Kutip Tambang" : "Let Them Board & Collect Fare")}</strong>
            <span>${lang === "ms" ? "Jika penumpang sah, anda terima tambang RM & bonus apabila mereka turun." : "If genuine, earn RM fare & tip when they disembark."}</span>
          </div>
          <span class="choice-cost">+RM ${p.fare}</span>
        </button>
        <button class="choice-btn" data-vet="refuse">
          <div class="choice-main">
            <strong>${lang === "ms" ? "Tolak & Kunci Pintu (Teruskan Jalan)" : "Decline & Keep Doors Locked"}</strong>
            <span>${lang === "ms" ? "Pilihan selamat jika anda mengesyaki anomali." : "Safe call if you spot anomaly clues."}</span>
          </div>
          <span class="choice-cost">${lang === "ms" ? "Deduksi" : "Deduction"}</span>
        </button>
      `;

      $("choicesList").querySelectorAll(".choice-btn").forEach((btn) => {
        btn.addEventListener("click", () => resolvePassenger(p, btn.dataset.vet === "board"));
      });
    } else if (state.phase === "pitstop") {
      renderPitStop(toStop);
    }
  }

  function applyDeltas(deltas) {
    const diff = DATA.difficulties[state.diffId];
    const applied = {};

    let fuelDelta = deltas.fuel || 0;
    if (fuelDelta < 0) fuelDelta = Math.round(fuelDelta * diff.fuelDrainMult);
    if (fuelDelta) {
      state.fuel = clamp(state.fuel + fuelDelta, 0, 100);
      applied.fuel = fuelDelta;
    }

    let hullDelta = deltas.hull || 0;
    if (hullDelta < 0) hullDelta = Math.round(hullDelta * diff.penaltyMult);
    if (hullDelta) {
      state.hull = clamp(state.hull + hullDelta, 0, 100);
      applied.hull = hullDelta;
    }

    let sanityDelta = deltas.sanity || 0;
    if (sanityDelta < 0) {
      if (state.items.charm) sanityDelta = Math.round(sanityDelta * 0.65);
      sanityDelta = Math.round(sanityDelta * diff.penaltyMult);
    }
    if (sanityDelta) {
      state.sanity = clamp(state.sanity + sanityDelta, 0, 100);
      applied.sanity = sanityDelta;
    }

    if (deltas.money) {
      state.money = Math.max(0, state.money + deltas.money);
      applied.money = deltas.money;
    }
    if (deltas.score) {
      state.score += deltas.score;
      applied.score = deltas.score;
    }

    return applied;
  }

  function showOutcome(text, applied) {
    $("choicesList").classList.add("hidden");
    $("outcomeBox").classList.remove("hidden");
    $("outcomeText").textContent = text;

    const pills = [];
    const pushPill = (val, label) => {
      if (!val) return;
      const cls = val > 0 ? "delta-pos" : "delta-neg";
      pills.push(`<span class="delta-pill ${cls}">${val > 0 ? "+" : ""}${val} ${label}</span>`);
    };
    pushPill(applied.fuel, "⛽");
    pushPill(applied.hull, "🔧");
    pushPill(applied.sanity, "🧭");
    if (applied.money) {
      const cls = applied.money > 0 ? "delta-pos" : "delta-neg";
      pills.push(`<span class="delta-pill ${cls}">${applied.money > 0 ? "+" : "-"}RM ${Math.abs(applied.money)}</span>`);
    }
    if (applied.score) {
      pills.push(`<span class="delta-pill delta-neu">+${applied.score} pts</span>`);
    }
    $("outcomeDeltas").innerHTML = pills.join("");

    renderPlayHUD();
    saveState();

    if (state.fuel <= 0 || state.hull <= 0 || state.sanity <= 0) {
      $("btnNextStep").textContent = lang === "ms" ? "Lihat Laporan Ekspedisi →" : "View Expedition Report →";
    } else {
      $("btnNextStep").textContent = t("continueJourney");
    }
  }

  function resolveEncounterChoice(enc, idx) {
    const choice = enc.choices[idx];
    if (choice.consumeItem && state.items[choice.consumeItem] > 0) {
      state.items[choice.consumeItem] -= 1;
    }
    const res = choice.resolve(state);
    const applied = applyDeltas(res.deltas || {});
    if ((applied.hull || 0) < -8 || (applied.sanity || 0) < -8) {
      window.SoundEngine.warn();
    } else {
      window.SoundEngine.good();
    }
    state.encounterCursor += 1;
    showOutcome(loc(res.text), applied);
  }

  function resolvePassenger(p, board) {
    let text = "";
    let deltas = {};
    if (board) {
      if (p.isAnomaly) {
        state.anomaliesBoarded += 1;
        text = loc(p.trapText);
        deltas = { sanity: -22, hull: -8, fuel: -4, score: 20 };
        window.SceneRenderer.triggerBoardingAnim(
          "vanish",
          [p.name],
          lang === "ms" ? `👁️ ${p.name} lenyap di pintu...` : `👁️ ${p.name} vanishes at the door...`
        );
        window.SoundEngine.warn();
      } else {
        state.passengers.push({ name: p.name, ticket: p.ticket, dest: p.dest });
        text = loc(p.goodText);
        deltas = {
          money: p.fare,
          sanity: p.bonusSanity || 6,
          hull: p.bonusHull || 0,
          score: 160
        };
        window.SceneRenderer.triggerBoardingAnim(
          "embark",
          [p.name],
          lang === "ms" ? `🧳 ${p.name} naik ke kabin (+RM ${p.fare})` : `🧳 ${p.name} boarding (+RM ${p.fare})`
        );
        window.SoundEngine.good();
      }
    } else {
      if (p.isAnomaly) {
        state.anomaliesAvoided += 1;
        text = loc(p.avoidText);
        deltas = { sanity: 10, score: 200 };
        window.SceneRenderer.triggerBoardingAnim(
          "refuse",
          [p.name],
          lang === "ms" ? `👁️ Bayang ${p.name} lenyap dalam kabus...` : `👁️ ${p.name} dissolves into the mist...`
        );
        window.SoundEngine.good();
      } else {
        text = lang === "ms"
          ? `Anda meninggalkan ${p.name} di bahu jalan. Selepas menyemak log, tiketnya sebenarnya sah—terlepas tambang RM${p.fare}.`
          : `You left ${p.name} by the roadside. Checking the log, their ticket was genuine—missed RM${p.fare} fare.`;
        deltas = { sanity: -4, score: 40 };
        window.SoundEngine.click();
      }
    }
    state.passengerCursor += 1;
    const applied = applyDeltas(deltas);
    showOutcome(text, applied);
  }

  function renderPitStop(stop) {
    $("eventTag").textContent = t("tagPitstop");
    $("eventTitle").textContent = lang === "ms"
      ? `Hentian ${stop.name} · Tamu & Servis Malam`
      : `${stop.name} Pit Stop · Night Market & Service`;
    $("eventBody").textContent = lang === "ms"
      ? "Isi minyak, baiki enjin, atau beli kelengkapan sebelum meneruskan segmen seterusnya."
      : "Refuel, repair your rig, or pick up tactical gear before rolling onto the next leg.";

    const actions = [
      {
        id: "refuel",
        label: lang === "ms" ? "Isi Minyak (+35% ⛽)" : "Refuel Tank (+35% ⛽)",
        sub: lang === "ms" ? "Diesel & petrol tempatan." : "Local highland fuel pump.",
        cost: 45,
        disabled: state.money < 45 || state.fuel >= 100,
        run: () => { state.money -= 45; state.fuel = clamp(state.fuel + 35, 0, 100); }
      },
      {
        id: "repair",
        label: lang === "ms" ? "Servis Enjin & Tayar (+30% 🔧)" : "Engine & Tire Service (+30% 🔧)",
        sub: lang === "ms" ? "Bengkel kecil tepi jalan." : "Roadside mechanic bay.",
        cost: 55,
        disabled: state.money < 55 || state.hull >= 100,
        run: () => { state.money -= 55; state.hull = clamp(state.hull + 30, 0, 100); }
      },
      ...Object.values(DATA.items).map((item) => ({
        id: "buy_" + item.id,
        label: `${item.icon} ${loc(item.name)}`,
        sub: loc(item.desc),
        cost: item.price,
        disabled: state.money < item.price || (item.passive && state.items[item.id] > 0),
        run: () => {
          state.money -= item.price;
          state.items[item.id] = (state.items[item.id] || 0) + 1;
        }
      })),
      {
        id: "depart",
        label: lang === "ms" ? "Bertolak ke Segmen Seterusnya →" : "Depart for Next Leg →",
        sub: lang === "ms" ? "Teruskan konvoi malam." : "Continue the night convoy.",
        cost: 0,
        disabled: false,
        run: () => advanceLeg()
      }
    ];

    $("choicesList").innerHTML = actions
      .map((a, idx) => `
        <button class="choice-btn" data-shop="${idx}" ${a.disabled ? "disabled" : ""}>
          <div class="choice-main">
            <strong>${a.label}</strong>
            <span>${a.sub}</span>
          </div>
          <span class="choice-cost">${a.cost ? `RM ${a.cost}` : "→"}</span>
        </button>
      `)
      .join("");

    $("choicesList").querySelectorAll(".choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = actions[Number(btn.dataset.shop)];
        window.SoundEngine.click();
        act.run();
        if (act.id !== "depart") {
          saveState();
          renderPlayHUD();
          renderPitStop(stop);
        }
      });
    });
  }

  function advanceAfterOutcome() {
    if (state.fuel <= 0 || state.hull <= 0 || state.sanity <= 0) {
      finishRun(false);
      return;
    }

    const route = DATA.routes[state.routeId];
    if (state.phase === "encounter") {
      // Every stop gets random disembarking & boarding!
      state.phase = "inspection";
    } else if (state.phase === "inspection") {
      if (state.legIndex >= route.stops.length - 2) {
        finishRun(true);
        return;
      }
      state.phase = "pitstop";
    }
    saveState();
    renderPlayHUD();
    renderCurrentPhase();
  }

  function seedInitialPassengers(routeId) {
    // Always start with at least 3 genuine passengers (random 3 to 5)
    const route = DATA.routes[routeId];
    const pool = DATA.randomPassengerPool[routeId];
    const count = 3 + Math.floor(Math.random() * 3); // 3, 4, or 5 passengers
    const shuffled = [...pool.names].sort(() => Math.random() - 0.5);
    const stops = route.stops.slice(1);
    const list = [];
    for (let i = 0; i < count; i++) {
      const destStop = stops[Math.floor(Math.random() * stops.length)];
      const num = 100 + Math.floor(Math.random() * 890);
      list.push({
        name: shuffled[i % shuffled.length],
        ticket: `${pool.prefix}${num}`,
        dest: destStop.name
      });
    }
    return list;
  }

  function maybeSpawnCabinGhost() {
    if (!state) return;
    if (!Array.isArray(state.cabinGhosts)) state.cabinGhosts = [];
    if (state.cabinGhosts.length >= 2) return;

    // Spawn 1 or 2 random ghosts hiding at the back!
    const ghostTemplates = [
      {
        id: "g1",
        name: lang === "ms" ? "Bayang Tanpa Wajah" : "Faceless Silhouette",
        sign: {
          ms: "Tiada dalam senarai tiket! Cermin berwap beku & jamnya terhenti 02:14.",
          en: "Not on the ticket manifest! Glass frosts over & watch is frozen at 02:14."
        }
      },
      {
        id: "g2",
        name: lang === "ms" ? "Wanita Berkebaya Basah" : "Woman in Soaking Kebaya",
        sign: {
          ms: "Menitiskan air sungai dingin di lantai kabin & merenung tepat ke cermin belakang.",
          en: "Dripping freezing river water on the floor, staring straight into your mirror."
        }
      },
      {
        id: "g3",
        name: lang === "ms" ? "Penumpang Tiket 1977" : "1977 Ticket Rider",
        sign: {
          ms: "Kaki tidak menyentuh lantai bas. Memegang tiket kuning lusuh bertarikh 1977.",
          en: "Feet don't touch the bus floor. Clutching a yellowed 1977 paper ticket."
        }
      },
      {
        id: "g4",
        name: lang === "ms" ? "Lelaki Baju Hujan Kelabu" : "Man in Grey Raincoat",
        sign: {
          ms: "Duduk kaku di barisan paling belakang tanpa bayang apabila lampu menyala.",
          en: "Sitting motionless in the last row casting no shadow under the cabin lamp."
        }
      }
    ];

    const targetCount = 2; // spawn up to 2 random ghosts when looking back
    const shuffled = [...ghostTemplates].sort(() => Math.random() - 0.5);
    while (state.cabinGhosts.length < targetCount) {
      const next = shuffled.find((g) => !state.cabinGhosts.some((x) => x.id === g.id));
      if (!next) break;
      state.cabinGhosts.push({ ...next, uid: next.id + "_" + Date.now() + "_" + Math.random() });
    }

    showToast(lang === "ms"
      ? `👻 ${state.cabinGhosts.length} lembaga dikesan di belakang! Tekan 👀 Penumpang di bucu kanan atas.`
      : `👻 ${state.cabinGhosts.length} ghosts detected in back! Tap 👀 Passengers at top-right.`);
  }

  function openPassengerInspector() {
    if (!state) return;
    if (!Array.isArray(state.cabinGhosts)) state.cabinGhosts = [];
    // Ensure at least 3 real passengers are always on board if some disembarked
    if (state.passengers.length < 3) {
      const extras = seedInitialPassengers(state.routeId);
      while (state.passengers.length < 3 && extras.length) {
        const cand = extras.pop();
        if (!state.passengers.some((p) => p.name === cand.name)) state.passengers.push(cand);
      }
    }

    const totalShown = state.passengers.length + state.cabinGhosts.length;
    $("cabinInspectIntro").textContent = lang === "ms"
      ? `Rekod tiket sah: ${state.passengers.length} penumpang · Kelihatan di belakang: ${totalShown} orang (${state.cabinGhosts.length} mencurigakan!). Halau lembaga sebelum Tenang anda menyusut.`
      : `Valid tickets: ${state.passengers.length} riders · Spotted in back: ${totalShown} (${state.cabinGhosts.length} suspicious!). Banish the ghosts before Composure drops.`;

    // Mix genuine passengers and up to 2 random ghosts across the back seats
    const seatEntries = [
      ...state.passengers.map((p) => ({ type: "human", data: p })),
      ...state.cabinGhosts.map((g) => ({ type: "ghost", data: g }))
    ];

    const cards = seatEntries.map((entry, idx) => {
      if (entry.type === "ghost") {
        const g = entry.data;
        return `
          <div class="seat-card ghost-alert">
            <div class="seat-top"><span>⚠️ ${lang === "ms" ? `KERUSI ${idx + 1}` : `SEAT ${idx + 1}`}</span><span>02:14</span></div>
            <div class="seat-avatar">👻</div>
            <strong>${g.name}</strong>
            <p class="seat-note">${loc(g.sign)}</p>
            <button class="btn-danger btn-block" data-banish="${g.uid}">🔦 ${lang === "ms" ? "Nyalakan Lampu & Halau" : "Flash Light & Banish"}</button>
          </div>
        `;
      }
      const p = entry.data;
      return `
        <div class="seat-card">
          <div class="seat-top"><span>${lang === "ms" ? `KERUSI ${idx + 1}` : `SEAT ${idx + 1}`}</span><span>${p.ticket}</span></div>
          <div class="seat-avatar">🧑</div>
          <strong>${p.name}</strong>
          <p class="seat-note">${lang === "ms" ? `Penumpang sah menuju ${p.dest || "destinasi"}. Duduk tenang.` : `Genuine passenger heading to ${p.dest || "stop"}. Resting calmly.`}</p>
        </div>
      `;
    });

    $("cabinSeatsGrid").innerHTML = cards.join("");
    $("cabinSeatsGrid").querySelectorAll("[data-banish]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.getAttribute("data-banish");
        drive.cabin = true;
        window.SceneRenderer.setCabinLight(true);
        state.cabinGhosts = state.cabinGhosts.filter((g) => g.uid !== uid);
        state.anomaliesAvoided += 1;
        state.score += 180;
        state.sanity = clamp(state.sanity + 8, 0, 100);
        window.SoundEngine.good();
        saveState();
        renderPlayHUD();
        openPassengerInspector();
        showToast(lang === "ms"
          ? "✨ Lembaga dihalau dengan lampu kabin! (+180 pts, +8 🧭)"
          : "✨ Ghost banished with cabin light! (+180 pts, +8 🧭)");
      });
    });
    openModal("modalPassengers");
  }

  function advanceLeg() {
    const route = DATA.routes[state.routeId];
    state.legIndex += 1;
    if (state.legIndex >= route.stops.length - 1) {
      finishRun(true);
      return;
    }
    state.phase = "driving";
    resetDriveControlsForLeg(true);
    window.SceneRenderer.resetRoad();
    maybeSpawnCabinGhost();
    saveState();
    renderPlayHUD();
    renderCurrentPhase();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function finishRun(victory) {
    state.ended = true;
    clearSave();
    const route = DATA.routes[state.routeId];
    const diff = DATA.difficulties[state.diffId];
    const finalStop = route.stops[route.stops.length - 1].name;
    const bonus = victory ? 300 + state.fuel * 2 + state.hull * 2 + state.sanity * 2 : 0;
    const finalScore = Math.round((state.score + bonus) * diff.scoreMult);

    let failReason = "";
    if (!victory) {
      if (state.fuel <= 0) failReason = lang === "ms" ? "Kehabisan minyak di tengah laluan berkabus." : "Ran out of fuel deep in the mist.";
      else if (state.hull <= 0) failReason = lang === "ms" ? "Enjin rosak teruk dan konvoi tersadai." : "Severe engine failure forced the convoy to halt.";
      else failReason = lang === "ms" ? "Ketenangan pemandu runtuh akibat gangguan misteri." : "Driver composure collapsed under mounting anomalies.";
    }

    $("endBadge").textContent = victory
      ? (lang === "ms" ? "EKSPEDISI BERJAYA" : "EXPEDITION COMPLETE")
      : (lang === "ms" ? "KONVOI TERSADAI" : "CONVOY STRANDED");

    $("endTitle").textContent = victory
      ? (lang === "ms" ? `Selamat Tiba di ${finalStop}` : `Safely Arrived at ${finalStop}`)
      : (lang === "ms" ? "Ekspedisi Terhenti Sebelum Fajar" : "Journey Halted Before Dawn");

    $("endDesc").textContent = victory
      ? (lang === "ms"
          ? `Fajar menyingsing di ${finalStop}. Anda mengharungi laluan malam dengan ${state.passengers.length} penumpang sah dan mengelak ${state.anomaliesAvoided} anomali.`
          : `Dawn breaks over ${finalStop}. You cleared the night route with ${state.passengers.length} genuine passengers and spotted ${state.anomaliesAvoided} anomalies.`)
      : failReason;

    $("endMetrics").innerHTML = `
      <div class="metric-box"><span>${lang === "ms" ? "Skor Akhir" : "Final Score"}</span><strong>${finalScore}</strong></div>
      <div class="metric-box"><span>${lang === "ms" ? "Tahap" : "Difficulty"}</span><strong>${loc(diff.label)}</strong></div>
      <div class="metric-box"><span>${lang === "ms" ? "Anomali Dielak" : "Anomalies Spotted"}</span><strong>${state.anomaliesAvoided}</strong></div>
      <div class="metric-box"><span>${lang === "ms" ? "Baki Tunai" : "Cash Left"}</span><strong>RM ${state.money}</strong></div>
    `;

    const routeLabel = state.routeId === "borneo" ? "🏔️ Borneo Mist (Sabah–Sarawak)" : "🛣️ Karak Lama 1977";
    const statusEmoji = victory ? "✅" : "⚠️";
    const shareText = [
      `KONVOI MALAM · ${routeLabel}`,
      `${statusEmoji} ${victory ? finalStop : "Stranded"} | ${loc(diff.label)} | ${finalScore} pts`,
      `⛽ ${state.fuel}% · 🔧 ${state.hull}% · 🧭 ${state.sanity}% · 🕵️ ${state.anomaliesAvoided} Anomali`,
      `https://dewatagiri.github.io/games/konvoi-malam/`
    ].join("\n");

    $("sharePreview").textContent = shareText;
    showScreen("screenEnd");
  }

  function renderCodexModal() {
    $("codexStats").textContent = lang === "ms"
      ? `${unlockedCodex.size} / ${DATA.codex.length} catatan laluan dibuka.`
      : `${unlockedCodex.size} / ${DATA.codex.length} field codex entries unlocked.`;

    $("codexGrid").innerHTML = DATA.codex
      .map((c) => {
        const open = unlockedCodex.has(c.id);
        return `
          <div class="codex-entry ${open ? "" : "locked"}">
            <strong>${open ? loc(c.title) : "???"}</strong>
            <p>${open ? loc(c.text) : (lang === "ms" ? "Temui semasa ekspedisi untuk membuka catatan ini." : "Discover during an expedition to unlock.")}</p>
          </div>
        `;
      })
      .join("");
  }

  function renderHowModal() {
    $("howList").innerHTML = DATA.i18n[lang].howItems.map((line) => `<li>${line}</li>`).join("");
  }

  function openModal(id) {
    if (id === "modalCodex") renderCodexModal();
    if (id === "modalHow") renderHowModal();
    $(id).classList.remove("hidden");
  }

  function closeModal(id) {
    $(id).classList.add("hidden");
  }

  function initSupportQR() {
    if (window.SUPPORT_QR) {
      $("imgQrMy").src = window.SUPPORT_QR.QR_MY;
      $("imgQrWise").src = window.SUPPORT_QR.QR_WISE;
      $("linkWise").href = window.SUPPORT_QR.WISE_URL;
    }
  }

  function isStandalone() {
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
  }

  function updateA2hsBar() {
    let dismissed = false;
    try { dismissed = localStorage.getItem(A2HS_OFF_KEY) === "1"; } catch {}
    const bar = $("a2hsBar");
    if (bar) bar.classList.toggle("hidden", isStandalone() || dismissed);
  }

  async function triggerInstallGuide() {
    const s = DATA.i18n[lang].installStrings;
    const ua = navigator.userAgent || "";
    const isIOS = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua);
    const isInApp = /FBAN|FBAV|Instagram|Line\/|MicroMessenger|TikTok|Snapchat/i.test(ua);

    $("btnOpenChrome").classList.add("hidden");

    if (isStandalone()) {
      $("installBody").innerHTML = `<p>${s.installed}</p><p>${s.find}</p>`;
      openModal("modalInstall");
      return;
    }

    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        if (choice && choice.outcome === "accepted") {
          $("installBody").innerHTML = `<p>${s.adding}</p><p>${s.find}</p>`;
          openModal("modalInstall");
          return;
        }
      } catch {}
    }

    if (isAndroid && isInApp) {
      const intentUrl = "intent://" + location.host + location.pathname + "#Intent;scheme=https;package=com.android.chrome;end";
      $("btnOpenChrome").href = intentUrl;
      $("btnOpenChrome").classList.remove("hidden");
      $("installBody").innerHTML = `<p>${s.inapp}</p><p>${s.and}</p>`;
    } else if (isIOS) {
      $("installBody").innerHTML = `<p>${s.ios}</p>`;
    } else if (isAndroid) {
      $("installBody").innerHTML = `<p>${s.and}</p><p>${s.find}</p>`;
    } else {
      $("installBody").innerHTML = `<p>${s.desktop}</p><p>${s.ios}</p><p>${s.and}</p>`;
    }
    openModal("modalInstall");
  }

  async function shareAppLink() {
    const shareData = {
      title: "Konvoi Malam",
      text: lang === "ms"
        ? "Cuba Konvoi Malam — permainan strategi konvoi malam Sabah–Sarawak & Karak Lama 1977!"
        : "Try Konvoi Malam — a tactical night-convoy mystery game across Sabah–Sarawak & Old Karak 1977!",
      url: APP_URL
    };
    if (navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch {}
    }
    try {
      await navigator.clipboard.writeText(APP_URL);
      showToast(t("linkCopiedToast"));
    } catch {
      showToast(APP_URL);
    }
  }

  function openLegalModal(kind) {
    const L = DATA.i18n[lang].legal;
    const isPrivacy = kind === "privacy";
    $("privacyActions").classList.toggle("hidden", !isPrivacy);
    if (kind === "disclaimer") {
      $("modalLegalTitle").textContent = L.disclaimerTitle;
      $("legalBody").innerHTML = L.disclaimerHtml;
    } else if (isPrivacy) {
      $("modalLegalTitle").textContent = L.privacyTitle;
      $("legalBody").innerHTML = L.privacyHtml;
    } else {
      $("modalLegalTitle").textContent = L.termsTitle;
      $("legalBody").innerHTML = L.termsHtml;
    }
    openModal("modalLegal");
  }

  function wipeAllLocalData() {
    try {
      localStorage.removeItem(SAVE_KEY);
      localStorage.removeItem(CODEX_KEY);
      localStorage.removeItem(A2HS_OFF_KEY);
    } catch {}
    state = null;
    unlockedCodex = new Set();
    checkResumeButton();
    updateA2hsBar();
    closeModal("modalLegal");
    showScreen("screenTitle");
    showToast(t("wipedToast"));
  }

  function bindEvents() {
    // Route cards
    document.querySelectorAll("#routeGrid .route-card").forEach((card) => {
      card.addEventListener("click", () => {
        selectedRoute = card.dataset.route;
        document.querySelectorAll("#routeGrid .route-card").forEach((c) => c.classList.toggle("active", c === card));
        applyTheme(selectedRoute);
        window.SoundEngine.click();
      });
    });

    // Difficulty cards
    document.querySelectorAll("#diffGrid .diff-card").forEach((card) => {
      card.addEventListener("click", () => {
        selectedDiff = card.dataset.diff;
        document.querySelectorAll("#diffGrid .diff-card").forEach((c) => c.classList.toggle("active", c === card));
        window.SoundEngine.click();
      });
    });

    $("btnStartRun").addEventListener("click", () => {
      if (!window.SoundEngine.isEnabled()) {
        const on = window.SoundEngine.toggle();
        syncOutsideAudioUI(on ? Math.round(window.SoundEngine.getAmbientVolume() * 100) : 0);
      }
      window.SoundEngine.click();
      createNewRun(selectedRoute, selectedDiff);
    });

    $("btnContinueRun").addEventListener("click", () => {
      const saved = loadSave();
      if (!saved) return;
      state = saved;
      resetDriveControlsForLeg(false);
      applyTheme(state.routeId);
      window.SceneRenderer.resetRoad();
      window.SceneRenderer.setLights(state.lights || "low");
      window.SceneRenderer.setPassengers((state.passengers || []).length);
      showScreen("screenPlay");
      renderPlayHUD();
      renderCurrentPhase();
    });

    $("btnHome").addEventListener("click", () => {
      showScreen("screenTitle");
      checkResumeButton();
    });

    $("btnLang").addEventListener("click", () => {
      lang = lang === "ms" ? "en" : "ms";
      applyI18n();
    });

    $("btnAudio").addEventListener("click", () => {
      const on = window.SoundEngine.toggle();
      syncOutsideAudioUI(on ? Math.round(window.SoundEngine.getAmbientVolume() * 100) : 0);
    });

    function syncOutsideAudioUI(pct) {
      const slider = $("outsideVolSlider");
      const muteBtn = $("btnMuteOutside");
      if (slider) slider.value = String(pct);
      if (muteBtn) muteBtn.classList.toggle("muted", pct === 0);
      const offLabel = lang === "ms" ? "Luar 0%" : "Outside 0%";
      $("btnAudio").innerHTML = `${pct > 0 ? "🔊" : "🔇"} <span>${pct > 0 ? `${t("audioOn")} (${pct}%)` : offLabel}</span>`;
    }

    $("outsideVolSlider").addEventListener("input", (e) => {
      const pct = Number(e.target.value);
      window.SoundEngine.setAmbientVolume(pct / 100);
      syncOutsideAudioUI(pct);
    });

    $("btnMuteOutside").addEventListener("click", () => {
      const cur = Math.round(window.SoundEngine.getAmbientVolume() * 100);
      const next = cur > 0 ? 0 : 55;
      window.SoundEngine.setAmbientVolume(next / 100);
      syncOutsideAudioUI(next);
    });

    $("btnCodex").addEventListener("click", () => openModal("modalCodex"));
    $("btnAccount").addEventListener("click", () => openModal("modalAccount"));
    $("btnFooterAccount").addEventListener("click", () => openModal("modalAccount"));
    $("btnSupportFromEnd").addEventListener("click", () => openModal("modalAccount"));
    $("btnHowTo").addEventListener("click", () => openModal("modalHow"));

    $("btnA2hsTop").addEventListener("click", triggerInstallGuide);
    $("btnInstallApp").addEventListener("click", triggerInstallGuide);
    $("btnFooterInstall").addEventListener("click", triggerInstallGuide);
    $("btnA2hsDismiss").addEventListener("click", () => {
      try { localStorage.setItem(A2HS_OFF_KEY, "1"); } catch {}
      updateA2hsBar();
    });
    $("btnShareApp").addEventListener("click", shareAppLink);

    $("btnFooterDisclaimer").addEventListener("click", () => openLegalModal("disclaimer"));
    $("btnFooterPrivacy").addEventListener("click", () => openLegalModal("privacy"));
    $("btnFooterTerms").addEventListener("click", () => openLegalModal("terms"));
    $("btnWipeData").addEventListener("click", wipeAllLocalData);

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
    });
    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      try { localStorage.setItem(A2HS_OFF_KEY, "1"); } catch {}
      updateA2hsBar();
    });

    // Keyboard support for brand home button
    $("btnHome").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        $("btnHome").click();
      }
    });

    // Escape key closes open modals
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        ["modalAccount", "modalCodex", "modalHow", "modalInstall", "modalLegal", "modalPassengers"].forEach(closeModal);
      }
    });

    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll(".modal-backdrop").forEach((bg) => {
      bg.addEventListener("click", (e) => {
        if (e.target === bg) bg.classList.add("hidden");
      });
    });

    // Car Dashboard Switches (Malaysian RHD Center Console)
    $("swLights").addEventListener("click", () => {
      if (!state) return;
      state.lights = state.lights === "fog" ? "low" : "fog";
      window.SceneRenderer.setLights(state.lights);
      window.SoundEngine.click();
      renderPlayHUD();
      saveState();
    });
    $("swWipers").addEventListener("click", () => {
      drive.wipers = !drive.wipers;
      window.SceneRenderer.setWipers(drive.wipers);
      window.SoundEngine.click();
      renderPlayHUD();
    });
    $("swCabin").addEventListener("click", () => {
      drive.cabin = !drive.cabin;
      window.SceneRenderer.setCabinLight(drive.cabin);
      window.SoundEngine.click();
      renderPlayHUD();
    });
    $("swMirror").addEventListener("click", () => {
      drive.mirror = !drive.mirror;
      window.SceneRenderer.setMirrorFocus(drive.mirror);
      window.SoundEngine.click();
      renderPlayHUD();
    });
    $("swHazard").addEventListener("click", () => {
      drive.hazard = !drive.hazard;
      window.SceneRenderer.setHazard(drive.hazard);
      window.SoundEngine.click();
      renderPlayHUD();
    });
    $("swHorn").addEventListener("click", () => {
      window.SoundEngine.horn();
    });
    $("swAuto").addEventListener("click", () => {
      if (state && state.phase !== "driving") {
        nudgeToCheckpointCard();
        return;
      }
      const order = ["semi", "auto", "manual"];
      const next = order[(order.indexOf(drive.steerMode) + 1) % order.length];
      setSteerMode(next, true);
      window.SoundEngine.click();
    });

    // 3-Way Steering Mode Selector Pills
    document.querySelectorAll("#steerModeBar .mode-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        setSteerMode(btn.dataset.mode, true);
        window.SoundEngine.click();
      });
    });
    $("swRadio").addEventListener("click", () => {
      if (!state) return;
      if (!window.SoundEngine.isRadioOn()) {
        window.SoundEngine.setRadioStation(state.stationId || "era", false);
      }
      window.SoundEngine.toggleRadio();
      renderPlayHUD();
    });
    $("swPassengers").addEventListener("click", () => {
      if (!state) return;
      window.SoundEngine.click();
      openPassengerInspector();
    });
    $("btnStagePassengers").addEventListener("click", () => {
      if (!state) return;
      window.SoundEngine.click();
      openPassengerInspector();
    });

    // Holdable Pedals & Steering Buttons
    // Minyak rule: hold >= 1.2s & release -> speed stays locked until you come back (tap Minyak / W or Brake)!
    function onGasPress() {
      if (state && state.phase !== "driving") {
        nudgeToCheckpointCard();
        return;
      }
      const now = performance.now();
      drive.wasLockedOnDown = drive.cruiseSpeed !== null;
      drive.gasDownAt = now;
      drive.gas = true;
      $("btnPedalGas").classList.add("pressed");
    }

    function onGasRelease() {
      if (!drive.gas) return;
      const heldMs = performance.now() - drive.gasDownAt;
      drive.gas = false;
      $("btnPedalGas").classList.remove("pressed");

      if (heldMs >= 1200 && drive.speed >= 10) {
        // Long press (>= 1.2s): lock speed at current km/j!
        drive.cruiseSpeed = Math.round(drive.speed);
        $("btnPedalGas").classList.add("locked");
        showToast(lang === "ms"
          ? `🔒 Kelajuan kekal pada ${drive.cruiseSpeed} km/j (Tekan Minyak semula atau Brek untuk perlahan)`
          : `🔒 Speed locked at ${drive.cruiseSpeed} km/h (Tap Gas again or Brake to slow down)`);
      } else if (drive.wasLockedOnDown) {
        // Came back & tapped Minyak while locked -> release lock so vehicle slows down!
        drive.cruiseSpeed = null;
        if (drive.steerMode === "auto") setSteerMode("semi", false);
        $("btnPedalGas").classList.remove("locked");
        showToast(lang === "ms"
          ? "🦶 Kawalan manual diambil alih — kelajuan menurun."
          : "🦶 Manual takeover — vehicle slowing down.");
      }
      drive.wasLockedOnDown = false;
    }

    function bindHold(el, prop) {
      const down = (e) => {
        e.preventDefault();
        if (prop === "gas") {
          onGasPress();
        } else {
          if (prop === "brake" && drive.cruiseSpeed !== null) {
            drive.cruiseSpeed = null;
            $("btnPedalGas").classList.remove("locked");
          }
          drive[prop] = true;
          el.classList.add("pressed");
        }
        if (el.setPointerCapture && e.pointerId != null) {
          try { el.setPointerCapture(e.pointerId); } catch {}
        }
      };
      const up = () => {
        if (prop === "gas") {
          onGasRelease();
        } else {
          drive[prop] = false;
          el.classList.remove("pressed");
        }
      };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    }
    bindHold($("btnPedalGas"), "gas");
    bindHold($("btnPedalBrake"), "brake");
    bindHold($("btnSteerLeft"), "left");
    bindHold($("btnSteerRight"), "right");

    // Interactive Steering Wheel Drag
    const wheelWrap = $("steeringWheelWrap");
    let wheelDragging = false;
    let wheelStartX = 0;
    wheelWrap.addEventListener("pointerdown", (e) => {
      wheelDragging = true;
      wheelStartX = e.clientX;
      wheelWrap.setPointerCapture(e.pointerId);
    });
    wheelWrap.addEventListener("pointermove", (e) => {
      if (!wheelDragging) return;
      const dx = e.clientX - wheelStartX;
      drive.dragSteer = Math.max(-1, Math.min(1, dx / 55));
    });
    const endDrag = () => { wheelDragging = false; drive.dragSteer = 0; };
    wheelWrap.addEventListener("pointerup", endDrag);
    wheelWrap.addEventListener("pointercancel", endDrag);

    // Keyboard WASD + Arrows + Car Switch Hotkeys (U/Z/F/L/R/H/V/X/P)
    window.addEventListener("keydown", (e) => {
      if ($("screenPlay").classList.contains("hidden")) return;
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
      const k = e.key.toLowerCase();
      const anyModalOpen = ["modalAccount", "modalCodex", "modalHow", "modalInstall", "modalLegal", "modalPassengers"]
        .some((id) => !$(id).classList.contains("hidden"));
      if (anyModalOpen) {
        if (k === "p" && !$("modalPassengers").classList.contains("hidden")) closeModal("modalPassengers");
        return;
      }
      if ((k === "w" || e.key === "ArrowUp") && !e.repeat) { onGasPress(); }
      if (k === "s" || e.key === "ArrowDown") {
        drive.cruiseSpeed = null;
        $("btnPedalGas").classList.remove("locked");
        drive.brake = true;
        $("btnPedalBrake").classList.add("pressed");
      }
      if (k === "a" || e.key === "ArrowLeft") { drive.left = true; $("btnSteerLeft").classList.add("pressed"); }
      if (k === "d" || e.key === "ArrowRight") { drive.right = true; $("btnSteerRight").classList.add("pressed"); }
      if (k === "u") $("swAuto").click();
      if (k === "z") $("swMirror").click();
      if (k === "f") $("swLights").click();
      if (k === "l") $("swCabin").click();
      if (k === "r") $("swRadio").click();
      if (k === "h") window.SoundEngine.horn();
      if (k === "v") $("swWipers").click();
      if (k === "p") $("swPassengers").click();
      if (k === "x") $("swHazard").click();
    });
    window.addEventListener("keyup", (e) => {
      const k = e.key.toLowerCase();
      if (k === "w" || e.key === "ArrowUp") { onGasRelease(); }
      if (k === "s" || e.key === "ArrowDown") { drive.brake = false; $("btnPedalBrake").classList.remove("pressed"); }
      if (k === "a" || e.key === "ArrowLeft") { drive.left = false; $("btnSteerLeft").classList.remove("pressed"); }
      if (k === "d" || e.key === "ArrowRight") { drive.right = false; $("btnSteerRight").classList.remove("pressed"); }
    });
    window.addEventListener("blur", () => {
      drive.gas = false;
      drive.brake = false;
      drive.left = false;
      drive.right = false;
      drive.dragSteer = 0;
      if ($("btnPedalGas")) $("btnPedalGas").classList.remove("pressed");
      if ($("btnPedalBrake")) $("btnPedalBrake").classList.remove("pressed");
      if ($("btnSteerLeft")) $("btnSteerLeft").classList.remove("pressed");
      if ($("btnSteerRight")) $("btnSteerRight").classList.remove("pressed");
    });

    // Clicking the checkpoint-paused progress bar jumps directly to the event card
    $("driveProgressWrap").addEventListener("click", () => {
      if (state && state.phase !== "driving") nudgeToCheckpointCard();
    });

    document.querySelector(".stage-wrap").addEventListener("click", () => window.SceneRenderer.skipBoardingAnim());

    // Obstacle & oncoming traffic collision handler from canvas
    window.SceneRenderer.setObstacleHandler((kind) => {
      if (!state || state.phase !== "driving") return;
      // Semi-Auto & Full Auto shield the vehicle from crashing!
      if (drive.steerMode === "semi" || drive.steerMode === "auto") {
        showToast(lang === "ms"
          ? "🛡️ Bantuan stereng mengelak halangan dengan selamat!"
          : "🛡️ Steering assist safely dodged the hazard!");
        return;
      }
      const baseDmg = kind === "traffic" ? 12 : 6;
      const dmg = state.diffId === "beginner" ? Math.round(baseDmg * 0.7) : state.diffId === "advanced" ? Math.round(baseDmg * 1.45) : baseDmg;
      state.hull = clamp(state.hull - dmg, 0, 100);
      window.SoundEngine.warn();
      const labelMs = kind === "traffic" ? "kenderaan bertentangan" : kind === "branch" ? "dahan" : "lubang";
      const labelEn = kind === "traffic" ? "oncoming traffic" : kind;
      showToast(lang === "ms"
        ? `Terlanggar ${labelMs}! -${dmg}% Enjin`
        : `Hit ${labelEn}! -${dmg}% Engine`);
      renderPlayHUD();
      if (state.hull <= 0) finishRun(false);
    });

    // Malaysian FM Radio Controls
    $("btnRadioPower").addEventListener("click", () => {
      if (!state) return;
      if (!window.SoundEngine.isRadioOn()) {
        window.SoundEngine.setRadioStation(state.stationId || "era", false);
      }
      window.SoundEngine.toggleRadio();
      renderPlayHUD();
    });

    $("fmPresets").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-station]");
      if (!btn || !state) return;
      state.stationId = btn.dataset.station;
      window.SoundEngine.setRadioStation(state.stationId, true);
      renderPlayHUD();
      saveState();
    });

    $("radioVolSlider").addEventListener("input", (e) => {
      window.SoundEngine.setRadioVolume(Number(e.target.value) / 100);
    });
    window.SoundEngine.setRadioStatusHandler(() => {
      if (state && !$("screenPlay").classList.contains("hidden")) renderPlayHUD();
    });

    // Use inventory item
    $("inventoryList").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-use]");
      if (!btn || !state) return;
      const id = btn.dataset.use;
      const item = DATA.items[id];
      if (!item || !(state.items[id] > 0) || item.passive) return;
      state.items[id] -= 1;
      if (item.effect.fuel) state.fuel = clamp(state.fuel + item.effect.fuel, 0, 100);
      if (item.effect.hull) state.hull = clamp(state.hull + item.effect.hull, 0, 100);
      if (item.effect.sanity) state.sanity = clamp(state.sanity + item.effect.sanity, 0, 100);
      window.SoundEngine.good();
      renderPlayHUD();
      saveState();
    });

    $("btnNextStep").addEventListener("click", () => {
      window.SoundEngine.click();
      advanceAfterOutcome();
    });

    if ($("btnSkipStop")) {
      $("btnSkipStop").addEventListener("click", () => {
        if (!state || state.phase === "driving") return;
        window.SoundEngine.click();
        advanceLeg();
      });
    }

    $("btnPlayAgain").addEventListener("click", () => {
      showScreen("screenTitle");
      checkResumeButton();
    });

    $("btnCopyShare").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($("sharePreview").textContent);
        showToast(t("copiedToast"));
      } catch {
        showToast("Copy failed — select text manually.");
      }
    });
  }

  function checkResumeButton() {
    const saved = loadSave();
    $("btnContinueRun").classList.toggle("hidden", !saved || saved.ended);
  }

  // Real-time Car Driving Loop (60fps)
  let lastDriveTs = performance.now();
  function driveLoop(now) {
    const dt = Math.min(0.05, (now - lastDriveTs) / 1000);
    lastDriveTs = now;

    if (state && !$("screenPlay").classList.contains("hidden") && state.phase === "driving") {
      if (drive.brake) {
        drive.cruiseSpeed = null;
        $("btnPedalGas").classList.remove("locked");
        drive.speed = Math.max(0, drive.speed - 95 * dt);
      } else if (drive.gas) {
        drive.speed = Math.min(98, drive.speed + 48 * dt);
      } else if (drive.cruiseSpeed !== null) {
        // Hold speed steady at the last long-press release speed!
        drive.speed += (drive.cruiseSpeed - drive.speed) * Math.min(1, dt * 6);
      } else if (drive.steerMode === "auto") {
        drive.speed = Math.min(68, drive.speed + 42 * dt);
      } else {
        drive.speed = Math.max(0, drive.speed - 28 * dt);
      }

      // Compute steering input according to 3-mode steering: 'semi' | 'auto' | 'manual'
      let desiredSteer = drive.dragSteer;
      if (drive.left) desiredSteer = -1;
      else if (drive.right) desiredSteer = 1;

      const carX = window.SceneRenderer.getCarX();
      const curve = window.SceneRenderer.getRoadCurve();
      const hazard = window.SceneRenderer.getNearestHazard ? window.SceneRenderer.getNearestHazard() : null;

      if (drive.steerMode === "auto") {
        // Full Auto: keep left Malaysian lane (-0.24), track curves, dodge hazards & oncoming traffic
        let targetX = -0.24;
        if (hazard && Math.abs(targetX - hazard.x) < 0.42) {
          targetX = hazard.x >= 0 ? -0.58 : 0.14;
        }
        desiredSteer = Math.max(-0.85, Math.min(0.85, (targetX - carX) * 1.9 + curve * (drive.speed / 120) * 0.34));
      } else if (drive.steerMode === "semi") {
        // Semi-Auto: human steers freely, but active anti-crash guard prevents hitting hazards or running off-road!
        if (hazard && Math.abs(carX - hazard.x) < 0.38) {
          const safeDir = hazard.x >= carX ? -0.9 : 0.9;
          desiredSteer = safeDir;
        } else if (carX < -0.78 && desiredSteer <= 0) {
          desiredSteer = 0.65;
        } else if (carX > 0.72 && desiredSteer >= 0) {
          desiredSteer = -0.65;
        }
      }

      drive.steerVal += (desiredSteer - drive.steerVal) * Math.min(1, dt * 10);
      window.SceneRenderer.setDriveInput(drive.speed, drive.steerVal);
      window.SoundEngine.setPace(drive.speed > 70 ? "fast" : drive.speed > 20 ? "steady" : "slow");

      // Rotate SVG steering wheel smoothly (-110deg..+110deg)
      const deg = Math.round(drive.steerVal * 110);
      $("steeringWheel").style.transform = `rotate(${deg}deg)`;
      $("valSpeed").textContent = String(Math.round(drive.speed));
      $("valGear").textContent = drive.speed > 2 ? "D" : "N";
      if ($("hondaSpeedBar")) $("hondaSpeedBar").style.width = `${Math.min(100, Math.round(drive.speed))}%`;

      // Advance live km odometer smoothly from Stop A to Stop B!
      const route = DATA.routes[state.routeId];
      const fromStop = route.stops[Math.min(state.legIndex, route.stops.length - 1)];
      const toStop = route.stops[Math.min(state.legIndex + 1, route.stops.length - 1)];
      $("driveProgressWrap").classList.remove("paused-prompt");

      // Road metres left on this leg, from the same rate that fills the progress bar below
      const legLen = Math.max(28, toStop.km - fromStop.km);
      window.SceneRenderer.setStopAhead((100 - drive.legProgress) * legLen * 0.72 / 1.15 / 3.6);

      if (drive.speed > 4) {
        const legKm = legLen;
        // Smooth highway cruise feel: ~32–44s per leg at 65–95 km/h
        drive.legProgress = Math.min(100, drive.legProgress + (drive.speed / (legKm * 0.72)) * dt * 1.15);
        const curKm = Math.round(fromStop.km + (toStop.km - fromStop.km) * (drive.legProgress / 100));

        $("teleDist").textContent = `${curKm} / ${route.totalKm} km`;
        $("barDrive").style.width = `${Math.round(drive.legProgress)}%`;
        $("drivePct").textContent = `${curKm} / ${toStop.km} km`;
        $("driveStatusText").textContent = lang === "ms"
          ? `${fromStop.name} → ${toStop.name} · ${Math.round(drive.speed)} km/j`
          : `${fromStop.name} → ${toStop.name} · ${Math.round(drive.speed)} km/h`;

        if (drive.legProgress >= 100) {
          drive.speed = 0;
          drive.gas = false;
          drive.brake = false;
          drive.cruiseSpeed = null;
          $("btnPedalGas").classList.remove("pressed", "locked");
          $("btnPedalBrake").classList.remove("pressed");
          window.SceneRenderer.setDriveInput(0, 0);
          state.score += 40;
          state.phase = "encounter";
          saveState();
          renderPlayHUD();
          renderCurrentPhase();
          showToast(lang === "ms"
            ? `📍 Tiba di ${toStop.name}! Pilih tindakan di bawah untuk teruskan.`
            : `📍 Arrived at ${toStop.name}! Pick an action below to continue.`);
          $("eventCard").scrollIntoView({ behavior: "smooth", block: "center" });
        }
      } else {
        const curKm = Math.round(fromStop.km + (toStop.km - fromStop.km) * (drive.legProgress / 100));
        $("barDrive").style.width = `${Math.round(drive.legProgress)}%`;
        $("drivePct").textContent = `${curKm} / ${toStop.km} km`;
        $("driveStatusText").textContent = lang === "ms"
          ? `${fromStop.name} → ${toStop.name} · Tekan Minyak (W) atau Auto`
          : `${fromStop.name} → ${toStop.name} · Hold Gas (W) or tap Auto`;
      }
    } else {
      drive.speed = Math.max(0, drive.speed - 90 * dt);
      window.SceneRenderer.setDriveInput(drive.speed, 0);
      if ($("valSpeed")) $("valSpeed").textContent = String(Math.round(drive.speed));
      if ($("valGear")) $("valGear").textContent = "P";
      if ($("hondaSpeedBar")) $("hondaSpeedBar").style.width = "0%";
      if (state && !$("screenPlay").classList.contains("hidden") && state.phase !== "driving") {
        $("driveProgressWrap").classList.add("paused-prompt");
        $("driveStatusText").textContent = lang === "ms"
          ? "⏸️ Berhenti di hentian — klik sini / selesaikan kad kejadian di bawah ↓"
          : "⏸️ Stopped at checkpoint — tap here / complete the event card below ↓";
      }
    }

    requestAnimationFrame(driveLoop);
  }

  initSupportQR();
  bindEvents();
  applyI18n();
  checkResumeButton();
  updateA2hsBar();
  requestAnimationFrame(driveLoop);
})();
