/* ============================================================
   UniScout — popup.js
   All DOM access happens AFTER DOMContentLoaded fires.
   ============================================================ */

(function () {
  "use strict";

  /* ── State ──────────────────────────────────────────────── */
  let originalData = null;
  let data = null;
  let searchQuery = "";
  let selectedUniversityIndex = -1;
  let progressListener = null;

  const defaultUrls = [
    "https://www.nu.edu.pk/",
    "https://www.uet.edu.pk/",
    "https://lums.edu.pk/",
    "https://www.pu.edu.pk/"
  ];

  /* ── Helpers ─────────────────────────────────────────────── */
  function esc(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function cnt(arr) {
    return Array.isArray(arr) ? arr.length : 0;
  }

  function setCnt(id, n) {
    const el = document.getElementById(id);
    if (el) el.textContent = n > 0 ? n : "—";
  }

  function filterArr(arr) {
    if (!searchQuery || !Array.isArray(arr)) return arr || [];
    return arr.filter(s => String(s).toLowerCase().includes(searchQuery));
  }

  function renderItems(arr, cls = "") {
    const list = filterArr(arr);
    if (!list || list.length === 0) {
      return '<div class="item" style="color:var(--muted)">No data found.</div>';
    }
    return list.map(s => {
      const m = String(s).match(/^\[(.+?)\]\s(.*)$/);
      if (m) {
        return `<div class="item ${cls}"><span style="color:var(--accent2);font-weight:700">[${esc(m[1])}]</span> ${esc(m[2])}</div>`;
      }
      return `<div class="item ${cls}">${esc(s)}</div>`;
    }).join("");
  }

  function section(label, html) {
    return `<div class="section-label">${label}</div><div class="item-list">${html}</div>`;
  }

  /* ── University name helpers ─────────────────────────────── */
  function getShortName(uni) {
    const name = (uni.meta && uni.meta.university) ? uni.meta.university : "";
    const lc = name.toLowerCase();
    if (lc.includes("fast") || lc.includes("emerging sciences")) return "FAST";
    if (lc.includes("lums") || lc.includes("management sciences")) return "LUMS";
    if (lc.includes("uet") || lc.includes("engineering and technology")) return "UET";
    if (lc.includes("punjab")) return "PU";
    if (lc.includes("aga khan")) return "AKU";
    if (lc.includes("comsats")) return "COMSATS";
    if (lc.includes("bahria")) return "BU";
    if (lc.includes("nust")) return "NUST";
    if (lc.includes("iqra")) return "IU";
    try {
      const domain = new URL(uni.meta.url).hostname.replace("www.", "");
      return domain.split(".")[0].toUpperCase().slice(0, 8);
    } catch (e) {
      return name.slice(0, 8).toUpperCase() || "UNI";
    }
  }

  /* ── Data merging ────────────────────────────────────────── */
  function createMergedData(universities) {
    if (!universities || universities.length === 0) return null;
    if (universities.length === 1) return universities[0];

    const merged = {
      meta: {
        university: "All Crawled Universities",
        description: `Unified dataset comparing ${universities.length} universities.`,
        url: "Multiple Targets",
        logo: null,
        elapsedMs: universities.reduce((a, u) => a + (u.meta && u.meta.elapsedMs ? u.meta.elapsedMs : 0), 0)
      },
      admission: [],
      fees: { lines: [], amounts: [] },
      hostels: [],
      departments: [],
      schedule: [],
      scholarships: [],
      deadlines: { lines: [], dates: [] },
      contact: { lines: [], emails: [], phones: [] },
      location: [],
      ranking: [],
      links: []
    };

    universities.forEach(uni => {
      const prefix = `[${getShortName(uni)}] `;
      const addPrefix = item => prefix + item;

      merged.admission = merged.admission.concat((uni.admission || []).map(addPrefix));
      if (uni.fees) {
        merged.fees.lines   = merged.fees.lines.concat((uni.fees.lines   || []).map(addPrefix));
        merged.fees.amounts = merged.fees.amounts.concat((uni.fees.amounts || []).map(addPrefix));
      }
      merged.hostels      = merged.hostels.concat((uni.hostels      || []).map(addPrefix));
      merged.departments  = merged.departments.concat((uni.departments  || []).map(addPrefix));
      merged.schedule     = merged.schedule.concat((uni.schedule     || []).map(addPrefix));
      merged.scholarships = merged.scholarships.concat((uni.scholarships || []).map(addPrefix));
      if (uni.deadlines) {
        merged.deadlines.lines = merged.deadlines.lines.concat((uni.deadlines.lines || []).map(addPrefix));
        merged.deadlines.dates = merged.deadlines.dates.concat((uni.deadlines.dates || []).map(addPrefix));
      }
      if (uni.contact) {
        merged.contact.lines  = merged.contact.lines.concat((uni.contact.lines  || []).map(addPrefix));
        merged.contact.emails = merged.contact.emails.concat((uni.contact.emails || []).map(addPrefix));
        merged.contact.phones = merged.contact.phones.concat((uni.contact.phones || []).map(addPrefix));
      }
      merged.location = merged.location.concat((uni.location || []).map(addPrefix));
      merged.ranking  = merged.ranking.concat((uni.ranking   || []).map(addPrefix));
      merged.links    = merged.links.concat(uni.links || []);
    });

    return merged;
  }

  /* ── Main init — runs after DOM is ready ─────────────────── */
  document.addEventListener("DOMContentLoaded", async () => {

    /* DOM refs — all safe here because DOM is loaded */
    const extractBtn   = document.getElementById("extract-btn");
    const downloadBtn  = document.getElementById("download-btn");
    const copyBtn      = document.getElementById("copy-btn");
    const progressWrap = document.getElementById("progress-wrap");
    const progressBar  = document.getElementById("progress-bar");
    const progressLbl  = document.getElementById("progress-label");
    const searchWrap   = document.getElementById("search-wrap");
    const searchInput  = document.getElementById("search");
    const timingEl     = document.getElementById("timing");
    const currentUrl   = document.getElementById("current-url");
    const crawlUrlsInput  = document.getElementById("crawl-urls");
    const overviewEmpty   = document.getElementById("overview-empty");
    const overviewContent = document.getElementById("overview-content");
    const uniSelect       = document.getElementById("uni-select");
    // Hide university selector as we focus on the current tab only
    uniSelect.style.display = "none";

    /* ── Set current tab URL in header ── */
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && tab.url && tab.url.startsWith("http")) {
        currentUrl.textContent = tab.url.replace(/^https?:\/\//, "").slice(0, 55);
          const cleanUrl = tab.url.split("?")[0].split("#")[0];
          // Auto-extract if .edu.pk domain
          if (cleanUrl.includes('.edu.pk')) {
            crawlUrlsInput.value = cleanUrl;
            // Trigger extraction automatically
            setTimeout(() => extractBtn.click(), 0);
          } else {
            crawlUrlsInput.value = '';
            alert('UniScout only supports .edu.pk domains. Please navigate to a supported site.');
          }
      } else {
        currentUrl.textContent = "—";
        crawlUrlsInput.value = "";
      }
    } catch (e) {
      currentUrl.textContent = "—";
      crawlUrlsInput.value = "";
    }

    /* ── Tab navigation ── */
    const searchablePanels = ["admission","fees","depts","scholarships","hostels","schedule","deadlines","contact"];

    document.querySelectorAll(".tab").forEach(tab => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
        document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
        tab.classList.add("active");
        const panel = document.getElementById("panel-" + tab.dataset.panel);
        if (panel) panel.classList.add("active");

        if (originalData) {
          if (tab.dataset.panel === "overview") {
            searchWrap.style.display = "flex";
            searchInput.style.display = "none";
          } else if (searchablePanels.includes(tab.dataset.panel)) {
            searchWrap.style.display = "flex";
            searchInput.style.display = "block";
          } else {
            searchWrap.style.display = "none";
          }
        } else {
          searchWrap.style.display = "none";
        }
      });
    });

    /* ── Search filter ── */
    searchInput.addEventListener("input", e => {
      searchQuery = e.target.value.toLowerCase().trim();
      if (data) renderAll();
    });

    /* ── University selector ── */
    function setupUniSelect() {
      uniSelect.innerHTML = "";
      const optAll = document.createElement("option");
      optAll.value = "-1";
      optAll.textContent = "All Universities";
      uniSelect.appendChild(optAll);

      originalData.universities.forEach((uni, idx) => {
        const opt = document.createElement("option");
        opt.value = idx.toString();
        let name = (uni.meta && uni.meta.university) ? uni.meta.university : (uni.meta && uni.meta.url ? uni.meta.url : "University " + (idx + 1));
        if (name.length > 28) name = name.slice(0, 26) + "…";
        opt.textContent = name;
        uniSelect.appendChild(opt);
      });

      uniSelect.style.display = "block";
      searchWrap.style.display = "flex";
      const activePanel = document.querySelector(".tab.active");
      searchInput.style.display = (activePanel && searchablePanels.includes(activePanel.dataset.panel)) ? "block" : "none";

      uniSelect.onchange = e => selectUniversity(parseInt(e.target.value, 10));
    }

    function selectUniversity(index) {
      selectedUniversityIndex = index;
      data = index === -1
        ? createMergedData(originalData.universities)
        : originalData.universities[index];

      overviewEmpty.style.display = "none";
      overviewContent.style.display = "block";
      renderAll();
    }

    function resetCrawlView() {
      originalData = null;
      data = null;
      selectedUniversityIndex = -1;
      overviewContent.style.display = "none";
      overviewEmpty.style.display = "block";
      uniSelect.style.display = "none";
      searchWrap.style.display = "none";
      downloadBtn.disabled = true;
      copyBtn.disabled = true;
      timingEl.textContent = "Ready";
      ["cnt-admission","cnt-fees","cnt-depts","cnt-schol","cnt-hostels","cnt-sched","cnt-dead","cnt-contact"]
        .forEach(id => setCnt(id, 0));
    }

    /* ── Extract button ── */
    extractBtn.addEventListener("click", async () => {
      const rawUrls = crawlUrlsInput.value
        .split("\n")
        .map(u => u.trim())
        .filter(Boolean);

      // Keep only .edu.pk domains
      const eduPkUrls = rawUrls.filter(u => u.includes('.edu.pk'));
      if (eduPkUrls.length === 0) {
        alert('Please enter at least one .edu.pk URL to crawl.');
        extractBtn.disabled = false;
        extractBtn.innerHTML = "⚡ Extract Data";
        return;
      }




      extractBtn.disabled = true;
      extractBtn.innerHTML = '<span class="spin"></span> Crawling…';
      progressWrap.style.display = "block";
      progressBar.style.width = "5%";
      progressBar.style.background = "";
      progressLbl.textContent = "Connecting to background crawler...";

      const t0 = performance.now();

      /* Remove any old listener first */
      if (progressListener) {
        try { chrome.runtime.onMessage.removeListener(progressListener); } catch (_) {}
      }

      progressListener = (msg) => {
        if (msg && msg.type === "CRAWL_PROGRESS") {
          progressBar.style.width = `${msg.percent || 0}%`;
          progressLbl.textContent = msg.status || "Working…";
        }
      };
      chrome.runtime.onMessage.addListener(progressListener);

      try {
        chrome.runtime.sendMessage({ type: "MULTI_CRAWL", urls: eduPkUrls }, (response) => {
          /* Always remove listener first */
          try { chrome.runtime.onMessage.removeListener(progressListener); } catch (_) {}
          progressListener = null;

          const runtimeErr = chrome.runtime.lastError;

          if (runtimeErr || !response || response.error) {
            progressBar.style.width = "100%";
            progressBar.style.background = "var(--red)";
            const errMsg = runtimeErr
              ? runtimeErr.message
              : (response && response.error ? response.error : "Crawl failed. Check console.");
            progressLbl.textContent = "Error: " + errMsg;
            extractBtn.disabled = false;
            extractBtn.innerHTML = "⚡ Extract Data";
            setTimeout(() => {
              progressWrap.style.display = "none";
              progressBar.style.background = "";
            }, 5000);
            return;
          }

          progressBar.style.width = "100%";
          progressLbl.textContent = "Crawl complete! ✓";
          const elapsed = Math.round(performance.now() - t0);
          timingEl.innerHTML = `Crawled in <span>${(elapsed / 1000).toFixed(1)}s</span>`;

          setTimeout(() => {
            progressWrap.style.display = "none";
            extractBtn.disabled = false;
            extractBtn.innerHTML = "⚡ Extract Data";

            // Use the response directly for a single university view
          originalData = response;
          data = response;
          selectedUniversityIndex = -1;
          overviewEmpty.style.display = "none";
          overviewContent.style.display = "block";
          renderAll();
          downloadBtn.disabled = false;
          copyBtn.disabled = false;
          }, 800);
        });
      } catch (e) {
        try { chrome.runtime.onMessage.removeListener(progressListener); } catch (_) {}
        progressListener = null;
        progressBar.style.background = "var(--red)";
        progressLbl.textContent = "Error: " + e.message;
        extractBtn.disabled = false;
        extractBtn.innerHTML = "⚡ Extract Data";
      }
    });

    /* ── Download ── */
    downloadBtn.addEventListener("click", () => {
      if (!originalData) return;
      let exportData, filename;
      if (selectedUniversityIndex === -1) {
        exportData = originalData;
        filename = "uniscout-all-universities.json";
      } else {
        exportData = originalData.universities[selectedUniversityIndex];
        const safeName = (exportData.meta && exportData.meta.university
          ? exportData.meta.university
          : "university"
        ).replace(/\s+/g, "-").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 30);
        filename = `uniscout-${safeName}.json`;
      }
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href = url; a.download = filename; a.click();
      URL.revokeObjectURL(url);
    });

    /* ── Copy ── */
    copyBtn.addEventListener("click", () => {
      if (!originalData) return;
      const exportData = selectedUniversityIndex === -1
        ? originalData
        : originalData.universities[selectedUniversityIndex];
      navigator.clipboard.writeText(JSON.stringify(exportData, null, 2)).then(() => {
        copyBtn.textContent = "✓ Copied";
        setTimeout(() => { copyBtn.textContent = "⧉"; }, 1500);
      }).catch(() => {
        copyBtn.textContent = "✗ Failed";
        setTimeout(() => { copyBtn.textContent = "⧉"; }, 1500);
      });
    });

    /* ── Render all panels ── */
    function renderAll() {
      if (!data) return;
      const d = data;

      /* Update tab counters */
      setCnt("cnt-admission", cnt(d.admission));
      setCnt("cnt-fees", cnt(d.fees && d.fees.lines) + cnt(d.fees && d.fees.amounts));
      setCnt("cnt-depts", cnt(d.departments));
      setCnt("cnt-schol", cnt(d.scholarships));
      setCnt("cnt-hostels", cnt(d.hostels));
      setCnt("cnt-sched", cnt(d.schedule));
      setCnt("cnt-dead", cnt(d.deadlines && d.deadlines.lines) + cnt(d.deadlines && d.deadlines.dates));
      setCnt("cnt-contact", cnt(d.contact && d.contact.emails) + cnt(d.contact && d.contact.phones));

      /* Overview */
      overviewContent.innerHTML = `
        <div class="summary" style="font-size:12px;color:var(--muted);margin:8px 0;">
          ${esc((d.meta && d.meta.university) || 'University')}: ${cnt(d.admission)} admissions, ${cnt(d.fees && d.fees.lines)} fee lines, ${cnt(d.departments)} departments.
        </div>
      `;

      document.getElementById("panel-admission").innerHTML =
        section("Admission Information", renderItems(d.admission, "highlight"));

      document.getElementById("panel-fees").innerHTML =
        section("Fee Amounts Detected", renderItems(d.fees && d.fees.amounts, "amount")) +
        section("Fee-Related Lines", renderItems(d.fees && d.fees.lines));

      document.getElementById("panel-depts").innerHTML =
        section("Departments, Faculties & Programs", renderItems(d.departments));

      document.getElementById("panel-scholarships").innerHTML =
        section("Scholarships & Financial Aid", renderItems(d.scholarships, "highlight"));

      document.getElementById("panel-hostels").innerHTML =
        section("Hostel & Accommodation", renderItems(d.hostels));

      document.getElementById("panel-schedule").innerHTML =
        section("Academic Schedule & Exams", renderItems(d.schedule));

      document.getElementById("panel-deadlines").innerHTML =
        section("Dates Detected on Page", renderItems(d.deadlines && d.deadlines.dates, "date")) +
        section("Deadline-Related Lines", renderItems(d.deadlines && d.deadlines.lines, "date"));

      document.getElementById("panel-contact").innerHTML =
        section("Email Addresses", renderItems(d.contact && d.contact.emails, "email")) +
        section("Phone Numbers", renderItems(d.contact && d.contact.phones, "phone")) +
        section("Contact Lines", renderItems(d.contact && d.contact.lines));

      const exportData = selectedUniversityIndex === -1
        ? originalData
        : originalData.universities[selectedUniversityIndex];
      document.getElementById("panel-raw").innerHTML =
        `<div id="raw-text">${esc(JSON.stringify(exportData, null, 2))}</div>`;
    }

  }); // end DOMContentLoaded

})(); // end IIFE