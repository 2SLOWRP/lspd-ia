// ===================== Config =====================
// Change this to your deployed Convex URL for production.
const CONVEX_URL = "http://127.0.0.1:3210";

const convexGlobal = window.convex || {};
const ConvexClient = convexGlobal.ConvexClient;
let client = null;
try {
  client = new ConvexClient(CONVEX_URL);
} catch (e) {
  console.error("Convex client init failed", e);
}

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

// ===================== State =====================
const state = {
  view: "public",
  sessionToken: localStorage.getItem("ia_session") || null,
  staff: null,
  complaints: [],
  currentComplaint: null,
  staffList: [],
  files: [],
};

// ===================== Helpers =====================
function toast(msg, type = "info") {
  const el = $("#toast");
  el.textContent = msg;
  el.className = "toast " + type;
  el.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), 3500);
}

function showView(name) {
  state.view = name;
  $$(".view").forEach((v) => v.classList.remove("active"));
  $("#view-" + name).classList.add("active");
  $$(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
}

function fmtDate(ts) {
  try { return new Date(ts).toLocaleString("ar-IQ"); } catch (e) { return new Date(ts).toLocaleString(); }
}

const STATUS_LABEL = { pending: "معلقة", in_review: "قيد المراجعة", resolved: "تم الحل", closed: "مغلقة" };
const PRIORITY_LABEL = { low: "منخفضة", normal: "عادية", high: "عالية", urgent: "عاجلة" };
const CATEGORY_LABEL = { complaint: "شكوى", message: "رسالة", report: "تقرير", suggestion: "اقتراح" };

function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c])); }

// ===================== Navigation =====================
$$(".nav-btn").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));

// ===================== Public form =====================
$("#cAnon").addEventListener("change", (e) => {
  $("#submitterFields").style.display = e.target.checked ? "none" : "block";
});

$("#cFiles").addEventListener("change", (e) => {
  state.files = Array.from(e.target.files);
  renderFileList();
});

function renderFileList() {
  const el = $("#fileList");
  if (!state.files.length) { el.innerHTML = ""; return; }
  el.innerHTML = state.files.map((f, i) => `<div class="file-item">${esc(f.name)} <span class="muted small">(${(f.size/1024/1024).toFixed(2)} MB)</span> <button type="button" data-i="${i}" class="x">✕</button></div>`).join("");
  $$(".file-item .x").forEach((b) => b.addEventListener("click", () => {
    state.files.splice(+b.dataset.i, 1);
    renderFileList();
  }));
}

$("#complaintForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#submitBtn");
  btn.disabled = true;
  btn.textContent = "جاري الإرسال...";
  try {
    // Upload files
    const attachments = [];
    for (const f of state.files) {
      const uploadUrl = await client.mutation("complaints:generateUploadUrl", {});
      const res = await fetch(uploadUrl, { method: "POST", headers: { "Content-Type": f.type || "application/octet-stream" }, body: f });
      if (!res.ok) throw new Error("فشل رفع الملف");
      const { storageId } = await res.json();
      attachments.push({ storageId, name: f.name, type: f.type, size: f.size });
    }

    const isAnon = $("#cAnon").checked;
    const result = await client.mutation("complaints:submitComplaint", {
      title: $("#cTitle").value.trim(),
      description: $("#cDesc").value.trim(),
      category: $("#cCategory").value,
      submitterName: isAnon ? undefined : $("#cName").value.trim() || undefined,
      submitterContact: isAnon ? undefined : $("#cContact").value.trim() || undefined,
      isAnonymous: isAnon,
      priority: $("#cPriority").value,
      attachments: attachments.length ? attachments : undefined,
    });

    $("#submitResult").classList.remove("hidden");
    $("#submitResult").innerHTML = `
      <div class="success">
        <h3>تم إرسال الشكوى بنجاح</h3>
        <p>رمز التتبع الخاص بك:</p>
        <code class="token">${esc(result.publicToken)}</code>
        <p class="muted small">احفظ هذا الرمز للتحقق من حالة شكواك.</p>
      </div>`;
    $("#complaintForm").reset();
    state.files = [];
    renderFileList();
    toast("تم إرسال الشكوى", "success");
  } catch (err) {
    console.error(err);
    toast("حدث خطأ: " + (err?.message || err), "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "إرسال الشكوى";
  }
});

// ===================== Track =====================
$("#trackForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const token = $("#trackToken").value.trim();
  if (!token) return;
  const el = $("#trackResult");
  el.innerHTML = "<p class='muted'>جاري البحث...</p>";
  try {
    const c = await client.query("complaints:getComplaintByToken", { publicToken: token });
    if (!c) { el.innerHTML = "<p class='error'>لم يتم العثور على شكوى بهذا الرمز.</p>"; return; }
    el.innerHTML = renderComplaintDetail(c, true);
    // reply form
    const rf = $("#replySubmitterForm");
    if (rf) rf.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const content = $("#replySubmitterContent").value.trim();
      if (!content) return;
      try {
        // upload files
        const files = Array.from($("#replySubmitterFiles").files);
        const attachments = [];
        for (const f of files) {
          const uploadUrl = await client.mutation("complaints:generateUploadUrl", {});
          const res = await fetch(uploadUrl, { method: "POST", headers: { "Content-Type": f.type || "application/octet-stream" }, body: f });
          const { storageId } = await res.json();
          attachments.push({ storageId, name: f.name, type: f.type, size: f.size });
        }
        await client.mutation("complaints:addReplySubmitter", {
          publicToken: token,
          content,
          attachments: attachments.length ? attachments : undefined,
        });
        toast("تم إرسال الرد", "success");
        // refresh
        const c2 = await client.query("complaints:getComplaintByToken", { publicToken: token });
        el.innerHTML = renderComplaintDetail(c2, true);
      } catch (err) {
        toast("خطأ: " + (err?.message || err), "error");
      }
    });
  } catch (err) {
    console.error(err);
    el.innerHTML = "<p class='error'>حدث خطأ.</p>";
  }
});

// ===================== Admin =====================
async function tryAutoSetup() {
  // If no staff exists, create first admin using form values (prompt).
  // We detect by attempting login; if fails with "Invalid credentials" and no staff, offer setup.
}

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("#loginEmail").value.trim();
  const pass = $("#loginPass").value;
  try {
    // First-time setup: try creating admin if no staff exists.
    try {
      await client.mutation("staff:createStaff", { name: email.split("@")[0], email, password: pass, role: "admin" });
      toast("تم إنشاء حساب المشرف", "success");
    } catch (e) {
      // staff may already exist; ignore
    }
    const res = await client.mutation("staff:login", { email, password: pass });
    state.sessionToken = res.token;
    state.staff = res.staff;
    localStorage.setItem("ia_session", res.token);
    try { history.replaceState(null, document.title, location.pathname + location.hash); } catch (e) {}
    showAdminPanel();
    toast("مرحبًا " + res.staff.name, "success");
  } catch (err) {
    console.error(err);
    toast("فشل الدخول: " + (err?.message || err), "error");
  }
});

function showAdminPanel() {
  $("#adminLogin").classList.add("hidden");
  $("#adminPanel").classList.remove("hidden");
  $("#adminName").textContent = state.staff?.name || "";
  $("#adminRole").textContent = state.staff?.role === "admin" ? "(مشرف)" : "(عضو)";
  loadComplaints();
  loadStaffList();
}

async function checkSession() {
  if (!state.sessionToken) return;
  try {
    const s = await client.query("staff:verifySession", { sessionToken: state.sessionToken });
    if (s) {
      state.staff = s;
      showAdminPanel();
    } else {
      state.sessionToken = null;
      localStorage.removeItem("ia_session");
    }
  } catch (e) {
    console.error(e);
  }
}

$("#logoutBtn").addEventListener("click", async () => {
  try { await client.mutation("staff:logout", { sessionToken: state.sessionToken }); } catch (e) {}
  state.sessionToken = null;
  state.staff = null;
  localStorage.removeItem("ia_session");
  try { history.replaceState(null, document.title, location.pathname + location.hash); } catch (e) {}
  $("#adminPanel").classList.add("hidden");
  $("#adminLogin").classList.remove("hidden");
  toast("تم الخروج", "info");
});

$("#refreshBtn").addEventListener("click", () => loadComplaints());

$("#filterStatus").addEventListener("change", () => loadComplaints());
$("#filterSearch").addEventListener("input", () => renderComplaintsList());

async function loadComplaints() {
  if (!state.sessionToken) return;
  try {
    const status = $("#filterStatus").value || undefined;
    const list = await client.query("complaints:listComplaints", { sessionToken: state.sessionToken, status });
    if (list === null) { toast("انتهت الجلسة", "error"); return; }
    state.complaints = list || [];
    renderComplaintsList();
  } catch (err) {
    console.error(err);
    toast("خطأ في التحميل", "error");
  }
}

function renderComplaintsList() {
  const q = ($("#filterSearch").value || "").toLowerCase();
  const filtered = state.complaints.filter((c) => !q || c.title.toLowerCase().includes(q));
  const el = $("#complaintsList");
  if (!filtered.length) { el.innerHTML = "<p class='muted'>لا توجد شكاوى.</p>"; return; }
  el.innerHTML = filtered.map((c) => `
    <div class="list-item" data-id="${c._id}">
      <div class="li-main">
        <strong>${esc(c.title)}</strong>
        <span class="muted small">${CATEGORY_LABEL[c.category] || c.category} • ${fmtDate(c.createdAt)}</span>
      </div>
      <div class="li-meta">
        <span class="pill status-${c.status}">${STATUS_LABEL[c.status] || c.status}</span>
        <span class="pill prio-${c.priority}">${PRIORITY_LABEL[c.priority] || c.priority}</span>
      </div>
    </div>`).join("");
  $$("#complaintsList .list-item").forEach((it) => it.addEventListener("click", () => openComplaint(it.dataset.id)));
}

async function openComplaint(id) {
  try {
    const c = await client.query("complaints:getComplaintStaff", { sessionToken: state.sessionToken, complaintId: id });
    if (!c) { toast("غير متاح", "error"); return; }
    state.currentComplaint = c;
    $("#complaintDetail").classList.remove("hidden");
    $("#complaintDetail").innerHTML = renderComplaintDetail(c, false);
    wireComplaintDetail(c);
    $("#complaintDetail").scrollIntoView({ behavior: "smooth" });
  } catch (err) {
    console.error(err);
    toast("خطأ", "error");
  }
}

function renderComplaintDetail(c, isSubmitter) {
  const atts = (c.attachments || []).map((a) => `<a href="${esc(a.url)}" target="_blank" class="att">${esc(a.name)}</a>`).join("");
  const replies = (c.replies || []).map((r) => `
    <div class="reply ${r.authorType}">
      <div class="reply-head">
        <strong>${esc(r.authorName || (r.authorType === "staff" ? "موظف" : "مقدم"))}</strong>
        <span class="muted small">${fmtDate(r.createdAt)}</span>
      </div>
      <p>${esc(r.content)}</p>
      ${(r.attachments || []).map((a) => `<a href="${esc(a.url)}" target="_blank" class="att">${esc(a.name)}</a>`).join("")}
    </div>`).join("");

  let actions = "";
  if (!isSubmitter) {
    actions = `
      <div class="actions">
        <select id="statusSelect">
          <option value="pending" ${c.status==="pending"?"selected":""}>معلقة</option>
          <option value="in_review" ${c.status==="in_review"?"selected":""}>قيد المراجعة</option>
          <option value="resolved" ${c.status==="resolved"?"selected":""}>تم الحل</option>
          <option value="closed" ${c.status==="closed"?"selected":""}>مغلقة</option>
        </select>
        <button class="btn" id="saveStatusBtn">حفظ الحالة</button>
        <button class="btn danger" id="deleteComplaintBtn">حذف</button>
      </div>`;
  }

  const replyForm = isSubmitter
    ? `<form id="replySubmitterForm" class="reply-form" method="post" onsubmit="return false;">
        <textarea id="replySubmitterContent" rows="3" placeholder="أضف ردًا..."></textarea>
        <input type="file" id="replySubmitterFiles" multiple>
        <button type="submit" class="btn primary">إرسال رد</button>
      </form>`
    : `<form id="replyStaffForm" class="reply-form" method="post" onsubmit="return false;">
        <textarea id="replyStaffContent" rows="3" placeholder="أضف ردًا..."></textarea>
        <input type="file" id="replyStaffFiles" multiple>
        <button type="submit" class="btn primary">إرسال رد</button>
      </form>`;

  return `
    <h3>${esc(c.title)}</h3>
    <div class="meta-row">
      <span class="pill status-${c.status}">${STATUS_LABEL[c.status] || c.status}</span>
      <span class="pill prio-${c.priority}">${PRIORITY_LABEL[c.priority] || c.priority}</span>
      <span class="muted small">${CATEGORY_LABEL[c.category] || c.category} • ${fmtDate(c.createdAt)}</span>
    </div>
    ${c.submitterName ? `<p class="muted small">المقدم: ${esc(c.submitterName)} ${c.submitterContact ? "• " + esc(c.submitterContact) : ""}</p>` : "<p class='muted small'>مجهول</p>"}
    <div class="desc">${esc(c.description)}</div>
    ${atts ? `<div class="atts">${atts}</div>` : ""}
    ${actions}
    <div class="replies">${replies || "<p class='muted'>لا توجد ردود.</p>"}</div>
    ${replyForm}`;
}

function wireComplaintDetail(c) {
  const saveBtn = $("#saveStatusBtn");
  if (saveBtn) saveBtn.addEventListener("click", async () => {
    try {
      await client.mutation("complaints:updateStatus", { sessionToken: state.sessionToken, complaintId: c._id, status: $("#statusSelect").value });
      toast("تم تحديث الحالة", "success");
      openComplaint(c._id);
      loadComplaints();
    } catch (err) { toast("خطأ: " + (err?.message || err), "error"); }
  });
  const delBtn = $("#deleteComplaintBtn");
  if (delBtn) delBtn.addEventListener("click", async () => {
    if (!confirm("هل أنت متأكد من حذف هذه الشكوى؟")) return;
    try {
      await client.mutation("complaints:deleteComplaint", { sessionToken: state.sessionToken, complaintId: c._id });
      toast("تم الحذف", "success");
      $("#complaintDetail").classList.add("hidden");
      loadComplaints();
    } catch (err) { toast("خطأ: " + (err?.message || err), "error"); }
  });

  const rf = $("#replyStaffForm");
  if (rf) rf.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const content = $("#replyStaffContent").value.trim();
    if (!content) return;
    try {
      const files = Array.from($("#replyStaffFiles").files);
      const attachments = [];
      for (const f of files) {
        const uploadUrl = await client.mutation("complaints:generateUploadUrl", {});
        const res = await fetch(uploadUrl, { method: "POST", headers: { "Content-Type": f.type || "application/octet-stream" }, body: f });
        const { storageId } = await res.json();
        attachments.push({ storageId, name: f.name, type: f.type, size: f.size });
      }
      await client.mutation("complaints:addReplyStaff", { sessionToken: state.sessionToken, complaintId: c._id, content, attachments: attachments.length ? attachments : undefined });
      toast("تم إرسال الرد", "success");
      openComplaint(c._id);
    } catch (err) { toast("خطأ: " + (err?.message || err), "error"); }
  });
}

// ===================== Staff management =====================
$("#newStaffBtn").addEventListener("click", () => {
  $("#staffPanel").classList.toggle("hidden");
  if (!$("#staffPanel").classList.contains("hidden")) loadStaffList();
});

async function loadStaffList() {
  if (!state.sessionToken) return;
  try {
    const list = await client.query("staff:listStaff", { sessionToken: state.sessionToken });
    if (!list) return;
    const el = $("#staffList");
    el.innerHTML = list.map((s) => `<div class="list-item compact"><strong>${esc(s.name)}</strong> <span class="muted small">${esc(s.email)} • ${s.role === "admin" ? "مشرف" : "عضو"}</span></div>`).join("");
  } catch (e) { console.error(e); }
}

$("#staffForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await client.mutation("staff:createStaff", {
      sessionToken: state.sessionToken,
      name: $("#sName").value.trim(),
      email: $("#sEmail").value.trim(),
      password: $("#sPass").value,
      role: $("#sRole").value,
    });
    toast("تمت إضافة العضو", "success");
    $("#staffForm").reset();
    loadStaffList();
  } catch (err) { toast("خطأ: " + (err?.message || err), "error"); }
});

// ===================== Init =====================
(async function init() {
  // Remove any credentials/query params left in the address bar.
  try { if (location.search) history.replaceState(null, document.title, location.pathname + location.hash); } catch (e) {}
  if (!client) {
    toast("تعذر الاتصال بالخادم", "error");
    return;
  }
  await checkSession();
  showView("public");
})();