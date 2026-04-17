/* ═══════════════════════════════════════════════════════════════
   ShortsCut — Application Logic v2
   Real-time progress tracking with step-by-step updates
   ═══════════════════════════════════════════════════════════════ */

const API_BASE = (location.hostname === "127.0.0.1" || location.hostname === "localhost")
  ? "http://localhost:8000" : "https://yt-shorts-worker.onrender.com";

const POLL_MS = 1500; // Poll every 1.5s for snappy updates

// ── DOM ──────────────────────────────────────────────────────

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

const headerStatus = $("#header-status");
const form = $("#process-form");
const urlInput = $("#youtube-url");
const submitBtn = $("#submit-btn");

// Progress elements
const progressSection = $("#progress-section");
const progressTitle = $("#progress-title");
const progressJobId = $("#progress-job-id");
const progressBadge = $("#progress-badge");
const progressBarFill = $("#progress-bar-fill");
const progressBarGlow = $("#progress-bar-glow");
const progressPercent = $("#progress-percent");
const stepDetailRow = $("#step-detail-row");
const stepDetailText = $("#step-detail-text");
const pipelineSteps = $$("#pipeline-steps .p-step");
const liveInfo = $("#live-info");

// Results
const resultsSection = $("#results-section");
const resultsSubtitle = $("#results-subtitle");
const resultsGrid = $("#results-grid");

// Toast
const errorToast = $("#error-toast");
const errorMessage = $("#error-message");

// ── State ──────────────────────────────────────────────────

let currentJobId = null;
let pollTimer = null;
let isSubmitting = false;
let lastStep = null;

// ── Ordered step list for progress tracking ────────────────

const STEP_ORDER = ["downloading", "extracting", "transcribing", "detecting", "rendering"];

// ── Health Check ─────────────────────────────────────────────

async function checkHealth() {
  try {
    const res = await fetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw 0;
    const data = await res.json();
    headerStatus.classList.remove("offline");
    headerStatus.classList.add("online");
    headerStatus.querySelector(".status-text").textContent =
      data.supabase_connected ? "Online" : "Standalone";
    return true;
  } catch {
    headerStatus.classList.remove("online");
    headerStatus.classList.add("offline");
    headerStatus.querySelector(".status-text").textContent = "Offline";
    return false;
  }
}

checkHealth();
setInterval(checkHealth, 30000);

// ── Form ─────────────────────────────────────────────────────

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (isSubmitting) return;

  const url = urlInput.value.trim();
  if (!url) return;

  const ytRe = /^(https?:\/\/)?(www\.)?(youtube\.com\/(watch\?v=|shorts\/)|youtu\.be\/)/;
  if (!ytRe.test(url)) { showToast("Enter a valid YouTube URL."); return; }

  if (!(await checkHealth())) { showToast("Worker offline — start the server first."); return; }

  setSubmitting(true);
  hideResults();

  try {
    const res = await fetch(`${API_BASE}/process`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        youtube_url: url,
        caption_style: $("#caption-style").value,
        max_shorts: parseInt($("#max-shorts").value, 10),
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: "Request failed" }));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }

    const data = await res.json();
    currentJobId = data.job_id;
    lastStep = null;

    showProgress(data.job_id);
    startPolling(data.job_id);
  } catch (err) {
    showToast(err.message);
  } finally {
    setSubmitting(false);
  }
});

// ── Polling ──────────────────────────────────────────────────

function startPolling(jobId) {
  stopPolling();
  pollJob(jobId);
  pollTimer = setInterval(() => pollJob(jobId), POLL_MS);
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

async function pollJob(jobId) {
  try {
    const res = await fetch(`${API_BASE}/jobs/${jobId}`);
    if (res.status === 404) return; // not created yet
    if (!res.ok) return;

    const job = await res.json();
    updateProgress(job);

    if (job.status === "completed") {
      stopPolling();
      showResults(job);
    } else if (job.status === "failed") {
      stopPolling();
      showToast(job.error_message || "Job failed.");
    }
  } catch {
    // silent
  }
}

// ── Progress UI ──────────────────────────────────────────────

function setSubmitting(state) {
  isSubmitting = state;
  submitBtn.disabled = state;
  submitBtn.classList.toggle("loading", state);
  urlInput.disabled = state;
}

function showProgress(jobId) {
  progressSection.hidden = false;
  progressJobId.textContent = `Job ${jobId.slice(0, 8)}…`;
  setProgressBar(0);
  setStepDetail("Initializing...");
  setBadge("processing");

  // Reset all steps
  pipelineSteps.forEach(s => { s.classList.remove("active", "done"); });
  liveInfo.hidden = true;

  // Scroll into view smoothly
  progressSection.scrollIntoView({ behavior: "smooth", block: "center" });
}

function updateProgress(job) {
  const percent = job.progress || 0;
  const step = job.step || "";
  const detail = job.step_detail || "";
  const status = job.status || "processing";

  setProgressBar(percent);
  setBadge(status);

  if (status === "completed") {
    progressTitle.textContent = "All done! 🎉";
    setStepDetail(`${job.shorts_created || 0} shorts created successfully`, "done");
  } else if (status === "failed") {
    progressTitle.textContent = "Processing failed";
    setStepDetail(detail || "An error occurred", "error");
  } else {
    progressTitle.textContent = job.step_label || "Processing...";
    setStepDetail(detail);
  }

  // Update pipeline step indicators
  updatePipelineSteps(step);

  // Update live info chips
  updateLiveInfo(job);
}

function setProgressBar(percent) {
  const p = Math.min(Math.max(percent, 0), 100);
  progressBarFill.style.width = p + "%";
  progressBarGlow.style.left = p + "%";
  progressPercent.textContent = p + "%";
}

function setBadge(status) {
  progressBadge.textContent = status;
  progressBadge.className = "progress-badge " + status;
}

function setStepDetail(text, state) {
  stepDetailText.textContent = text;
  stepDetailRow.classList.remove("done", "error");
  if (state) stepDetailRow.classList.add(state);

  // Swap spinner for check on done
  const icon = stepDetailRow.querySelector(".step-detail-icon");
  if (state === "done") {
    icon.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  } else if (state === "error") {
    icon.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  } else {
    icon.innerHTML = '<svg class="spinner-sm" width="16" height="16" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" fill="none" stroke-dasharray="50 70" stroke-linecap="round"/></svg>';
  }
}

function updatePipelineSteps(currentStep) {
  if (!currentStep || currentStep === "queued" || currentStep === "starting") return;

  const currentIdx = STEP_ORDER.indexOf(currentStep);
  if (currentIdx === -1) return;

  pipelineSteps.forEach(el => {
    const stepId = el.dataset.step;
    const idx = STEP_ORDER.indexOf(stepId);

    el.classList.remove("active", "done");
    if (idx < currentIdx) {
      el.classList.add("done");
    } else if (idx === currentIdx) {
      el.classList.add("active");
    }
  });
}

function updateLiveInfo(job) {
  let hasInfo = false;

  if (job.video_title) {
    const el = $("#info-title");
    el.hidden = false;
    $("#info-title-text").textContent = job.video_title.length > 40
      ? job.video_title.slice(0, 40) + "…" : job.video_title;
    hasInfo = true;
  }

  if (job.video_duration) {
    const el = $("#info-duration");
    el.hidden = false;
    const m = Math.floor(job.video_duration / 60);
    const s = Math.round(job.video_duration % 60);
    $("#info-duration-text").textContent = `${m}m ${s}s`;
    hasInfo = true;
  }

  if (job.segments_found != null && job.segments_found > 0) {
    const el = $("#info-segments");
    el.hidden = false;
    $("#info-segments-text").textContent = `${job.segments_found} segments`;
    hasInfo = true;
  }

  liveInfo.hidden = !hasInfo;
}

// ── Results ──────────────────────────────────────────────────

function showResults(job) {
  const shorts = job.shorts || [];
  if (!shorts.length) return;

  resultsSubtitle.textContent = `${shorts.length} short${shorts.length > 1 ? "s" : ""} generated from your video`;
  resultsGrid.innerHTML = "";

  shorts.forEach((short, i) => {
    const card = document.createElement("div");
    card.className = "result-card";
    card.style.animationDelay = `${i * 80}ms`;

    const dur = short.duration ? `${Math.round(short.duration)}s` : "—";
    const size = short.file_size_bytes ? `${(short.file_size_bytes / 1048576).toFixed(1)} MB` : "—";
    const score = short.virality_score != null ? (short.virality_score * 100).toFixed(0) + "%" : "—";

    let videoUrl = short.public_url || "";
    if (!videoUrl && short.path) {
      const pathParts = short.path.replace(/\\/g, '/').split('/output/');
      if (pathParts.length > 1) {
        videoUrl = `${API_BASE}/output/${pathParts[1]}`;
      } else {
        const parts = short.path.replace(/\\/g, '/').split('/');
        const filename = parts.pop();
        const jId = parts.pop();
        videoUrl = `${API_BASE}/output/${jId}/${filename}`;
      }
    }

    card.innerHTML = `
      <div class="result-video-wrapper">
        <video src="${videoUrl}" controls preload="metadata"></video>
        <div class="play-overlay">
          <div class="play-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-left: 2px;">
              <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
          </div>
        </div>
      </div>
      <div class="result-info-box">
        <div class="result-headline" title="${String(job.video_title || 'Generated Short').replace(/"/g, '&quot;')}">
          ${job.video_title || 'Generated Short'} - Part ${i + 1}
        </div>
        <div class="result-info-header">
           <span class="result-rank">#${i + 1}</span>
           <span class="result-score">${score} Match</span>
        </div>
        <div class="result-meta"><span>${dur}</span><span>${size}</span></div>
        <a href="${videoUrl}" download class="btn-download">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/>
            <line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
          Download
        </a>
      </div>
    `;
    resultsGrid.appendChild(card);
  });

  resultsSection.hidden = false;
  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

function hideResults() {
  resultsSection.hidden = true;
  resultsGrid.innerHTML = "";
}

// ── Toast ────────────────────────────────────────────────────

let toastTimer = null;

function showToast(msg) {
  errorMessage.textContent = msg;
  errorToast.hidden = false;
  void errorToast.offsetWidth;
  errorToast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    errorToast.classList.remove("visible");
    setTimeout(() => { errorToast.hidden = true; }, 300);
  }, 5000);
}

// ── Keyboard ─────────────────────────────────────────────────

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "k") {
    e.preventDefault();
    urlInput.focus();
    urlInput.select();
  }
});
