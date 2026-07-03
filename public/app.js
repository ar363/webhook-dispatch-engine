const $ = (sel) => document.querySelector(sel);

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function shortId(id) {
  return String(id).slice(0, 8);
}

function newIdempotencyKey() {
  $("#idempotency-key").value = "evt-" + crypto.randomUUID().slice(0, 8);
}

// ---------- health ----------

async function refreshHealth() {
  try {
    const h = await api("GET", "/health");
    $("#pill-mysql").dataset.state = h.mysql === "connected" ? "ok" : "error";
    $("#pill-redis").dataset.state = h.redis === "connected" ? "ok" : "error";
    $("#pill-queue").dataset.state = "ok";
    $("#queue-depth").textContent = h.queue_depth;
  } catch {
    $("#pill-mysql").dataset.state = "error";
    $("#pill-redis").dataset.state = "error";
  }
}

// ---------- subscribers ----------

let knownEventTypes = new Set();

async function refreshSubscribers() {
  const subs = await api("GET", "/subscriptions");
  const list = $("#subscriber-list");

  if (subs.length === 0) {
    list.innerHTML = `<p class="empty">No subscribers yet. Add one above to start receiving events.</p>`;
  } else {
    list.innerHTML = subs.map((s) => `
      <div class="sub-card" data-id="${s.id}">
        <div class="meta">
          <div class="event-type">${escapeHtml(s.event_type)}</div>
          <div class="url">${escapeHtml(s.endpoint_url)}</div>
        </div>
        <div style="display:flex; align-items:center; gap:10px;">
          <span class="rate">${s.rate_limit_per_min}/min</span>
          <button class="btn btn-ghost" data-delete="${s.id}">Remove</button>
        </div>
      </div>
    `).join("");
  }

  knownEventTypes = new Set(subs.map((s) => s.event_type));
  $("#event-types").innerHTML = [...knownEventTypes]
    .map((t) => `<option value="${escapeHtml(t)}"></option>`).join("");

  list.querySelectorAll("[data-delete]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await api("DELETE", `/subscriptions/${btn.dataset.delete}`);
        await refreshSubscribers();
      } catch (e) {
        btn.disabled = false;
        alert(e.message);
      }
    });
  });
}

// ---------- activity ----------

function statusLabel(job) {
  switch (job.status) {
    case "pending": return job.attempts > 0 ? "RETRYING" : "QUEUED";
    case "processing": return "IN FLIGHT";
    case "delivered": return "DELIVERED";
    case "dead": return "DEAD";
    default: return job.status.toUpperCase();
  }
}

async function refreshActivity() {
  const jobs = await api("GET", "/jobs");
  const el = $("#activity-list");

  if (jobs.length === 0) {
    el.innerHTML = `<p class="empty">Nothing has moved through the pipeline yet.</p>`;
    return;
  }

  el.innerHTML = jobs.map((j) => `
    <div class="wire-row" data-status="${j.status}">
      <div class="wire-node"><span class="dot"></span></div>
      <div class="wire-info">
        <span class="job-id">job_${shortId(j.id)}</span>
        <span class="route">${escapeHtml(j.event_type)} <span class="arrow">&rarr;</span> ${escapeHtml(j.endpoint_url)}</span>
      </div>
      <span class="wire-status">${statusLabel(j)}${j.attempts > 0 ? ` &middot; attempt ${j.attempts}` : ""}</span>
    </div>
  `).join("");
}

// ---------- DLQ ----------

async function refreshDlq() {
  const rows = await api("GET", "/dlq");
  const el = $("#dlq-list");

  if (rows.length === 0) {
    el.innerHTML = `<p class="empty">Empty. Failed deliveries land here after 5 attempts.</p>`;
    return;
  }

  el.innerHTML = rows.map((r) => `
    <div class="dlq-row" data-id="${r.id}">
      <span class="job-id" style="font-family:var(--mono); color:var(--muted); font-size:12px;">dlq_${shortId(r.id)}</span>
      <span class="reason">${escapeHtml(r.failure_reason || "unknown error")}</span>
      <button class="btn btn-retry" data-retry="${r.id}">Retry &#8635;</button>
    </div>
  `).join("");

  el.querySelectorAll("[data-retry]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = "Retrying…";
      try {
        await api("POST", `/dlq/${btn.dataset.retry}/retry`);
        await refreshActivity();
        btn.textContent = "Retry ☵";
        btn.disabled = false;
      } catch (e) {
        alert(e.message);
        btn.disabled = false;
      }
    });
  });
}

// ---------- forms ----------

$("#form-subscribe").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const note = $("#subscribe-note");
  const fd = new FormData(form);
  const body = {
    event_type: fd.get("event_type").trim(),
    endpoint_url: fd.get("endpoint_url").trim(),
    secret: fd.get("secret").trim() || undefined,
    rate_limit_per_min: fd.get("rate_limit_per_min") ? Number(fd.get("rate_limit_per_min")) : undefined,
  };
  try {
    await api("POST", "/subscriptions", body);
    note.textContent = "Subscriber added.";
    note.className = "form-note ok";
    form.reset();
    await refreshSubscribers();
  } catch (err) {
    note.textContent = err.message;
    note.className = "form-note err";
  }
});

$("#form-event").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const note = $("#event-note");
  const fd = new FormData(form);

  let payload;
  try {
    payload = JSON.parse(fd.get("payload"));
  } catch {
    note.textContent = "Payload must be valid JSON.";
    note.className = "form-note err";
    return;
  }

  const body = {
    event_type: fd.get("event_type").trim(),
    payload,
    idempotency_key: fd.get("idempotency_key").trim(),
  };

  try {
    const res = await api("POST", "/events", body);
    note.textContent = res.jobs_enqueued !== undefined
      ? `Ingested. ${res.jobs_enqueued} job(s) enqueued.`
      : "Duplicate idempotency key — original event returned, nothing re-enqueued.";
    note.className = "form-note ok";
    newIdempotencyKey();
    await refreshActivity();
  } catch (err) {
    note.textContent = err.message;
    note.className = "form-note err";
  }
});

// ---------- boot ----------

newIdempotencyKey();
refreshHealth();
refreshSubscribers();
refreshActivity();
refreshDlq();

setInterval(refreshHealth, 1500);
setInterval(refreshActivity, 1500);
setInterval(refreshDlq, 1500);
setInterval(refreshSubscribers, 4000);
