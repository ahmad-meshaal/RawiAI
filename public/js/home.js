(async function () {
  await app.renderHeader("home");
  const user = await app.requireAuth();
  if (!user) return;

  const content = document.getElementById("content");

  async function load() {
    content.innerHTML = `<div class="grid cols-3"><div class="card"><div class="skeleton" style="height: 80px;"></div></div><div class="card"><div class="skeleton" style="height: 80px;"></div></div></div>`;
    try {
      const novels = await api.get("/api/novels");
      render(novels);
    } catch (err) {
      content.innerHTML = `<div class="alert error">${app.esc(err.message)}</div>`;
    }
  }

  function render(novels) {
    if (!novels.length) {
      content.innerHTML = `
        <div class="empty">
          <div class="icon">📖</div>
          <h3>لا توجد روايات بعد</h3>
          <p>لم تكتب أي رواية حتى الآن. ابدأ رحلتك الأدبية بإنشاء روايتك الأولى.</p>
          <button id="emptyNew" class="btn">+ ابدأ روايتك الأولى</button>
        </div>`;
      document.getElementById("emptyNew").onclick = openCreate;
      return;
    }
    content.innerHTML = `<div class="grid cols-3">${novels.map(cardHtml).join("")}</div>`;
    content.querySelectorAll("[data-novel-id]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("[data-action]")) return;
        window.location.href = `novel.html?id=${el.dataset.novelId}`;
      });
    });
    content.querySelectorAll('[data-action="delete"]').forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        if (!confirm("هل أنت متأكد من حذف هذه الرواية؟ لا يمكن التراجع.")) return;
        try {
          await api.del("/api/novels/" + id);
          app.toast("تم الحذف", "success");
          load();
        } catch (err) { app.toast(err.message, "error"); }
      });
    });
  }

  function cardHtml(n) {
    const date = n.createdAt ? new Date(n.createdAt).toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" }) : "";
    return `
      <div class="novel-card" data-novel-id="${n.id}">
        <div class="stripe"></div>
        <div class="body">
          <div class="row between">
            <span class="tag">${app.esc(n.genre)}</span>
            ${n.status === "published" ? '<span style="color: var(--green); font-weight: 600; font-size: 0.85rem;">منشورة</span>' : ''}
          </div>
          <h3>${app.esc(n.title)}</h3>
          <p class="synopsis">${app.esc(n.synopsis || "لا يوجد ملخص...")}</p>
        </div>
        <div class="footer">
          <span>📅 ${date}</span>
          <button class="btn ghost sm danger" data-action="delete" data-id="${n.id}" title="حذف">🗑</button>
        </div>
      </div>`;
  }

  function openCreate() {
    const m = app.showModal(`
      <h3>مشروع أدبي جديد</h3>
      <p class="text-muted">املأ البيانات الأساسية لروايتك. يمكنك تعديلها لاحقاً.</p>
      <form id="createForm">
        <div class="field"><label>عنوان الرواية</label>
          <input class="input" name="title" required placeholder="مثال: ليالي بغداد" />
        </div>
        <div class="field"><label>التصنيف الأدبي</label>
          <input class="input" name="genre" required placeholder="مثال: تاريخي، خيال، دراما..." />
        </div>
        <div class="field"><label>ملخص قصير (اختياري)</label>
          <textarea class="textarea" name="synopsis" placeholder="عن ماذا تدور القصة؟"></textarea>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn secondary" id="cancelBtn">إلغاء</button>
          <button type="submit" class="btn" id="submitBtn">بدء الكتابة</button>
        </div>
      </form>`);
    m.modal.querySelector("#cancelBtn").onclick = m.close;
    m.modal.querySelector("#createForm").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = Object.fromEntries(fd.entries());
      const btn = m.modal.querySelector("#submitBtn");
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> جاري الإنشاء...';
      try {
        const novel = await api.post("/api/novels", body);
        app.toast("تم إنشاء الرواية", "success");
        window.location.href = `novel.html?id=${novel.id}`;
      } catch (err) {
        btn.disabled = false; btn.textContent = "بدء الكتابة";
        app.toast(err.message, "error");
      }
    };
  }
  document.getElementById("newNovelBtn").onclick = openCreate;
  load();
})();
