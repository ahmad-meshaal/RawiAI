(async function () {
  await app.renderHeader();
  const me = await app.requireAuth();
  if (!me) return;

  const id = Number(app.qp("id"));
  const content = document.getElementById("content");
  if (!id) {
    content.innerHTML = '<div class="alert error">رواية غير موجودة</div>';
    return;
  }

  let novel = null, chapters = [], characters = [];

  async function loadAll() {
    try {
      [novel, chapters, characters] = await Promise.all([
        api.get("/api/novels/" + id),
        api.get(`/api/novels/${id}/chapters`),
        api.get(`/api/novels/${id}/characters`),
      ]);
      render();
    } catch (err) {
      content.innerHTML = `<div class="alert error">${app.esc(err.message)}</div>`;
    }
  }

  function isOwner() { return novel && novel.authorId === me.id; }

  function render() {
    const ownerBadge = isOwner() ? "" : '<span class="alert info" style="display:inline-block; padding: 0.2rem 0.6rem; margin: 0;">عرض فقط</span>';
    const coverHtml = novel.coverUrl
      ? `<img src="${app.esc(api.fileUrl(novel.coverUrl))}" alt="" style="width: 100%; max-width: 240px; border-radius: var(--radius); box-shadow: var(--shadow);" />`
      : `<div style="width: 240px; height: 320px; background: var(--paper-dim); border-radius: var(--radius); display: flex; align-items: center; justify-content: center; font-size: 4rem; color: var(--muted);">📖</div>`;
    content.innerHTML = `
      <a href="index.html" class="text-muted">← العودة لمكتبتي</a>
      <div class="card mt-2">
        <div class="row" style="align-items: flex-start;">
          <div>${coverHtml}</div>
          <div style="flex: 1; min-width: 240px;">
            <div class="row between">
              <div>
                <span class="tag">${app.esc(novel.genre)}</span>
                ${novel.status === "published" ? '<span style="color: var(--green); font-weight:700; margin-right: 0.5rem;">منشورة ✓</span>' : ''}
              </div>
              ${ownerBadge}
            </div>
            <h1 style="margin-top: 0.5rem;">${app.esc(novel.title)}</h1>
            <p>${app.esc(novel.synopsis || "لا يوجد ملخص.")}</p>
            <div class="row gap-sm">
              ${isOwner() ? `<button class="btn secondary sm" id="editBtn">تعديل البيانات</button>
                <button class="btn secondary sm" id="coverBtn">🎨 توليد غلاف</button>
                ${novel.status !== "published"
                  ? '<button class="btn sm" id="publishBtn">📢 نشر للعامة</button>'
                  : '<button class="btn secondary sm" id="unpublishBtn">إلغاء النشر</button>'}` : ""}
              <a href="export.html?id=${novel.id}" class="btn secondary sm">📄 تصدير PDF</a>
            </div>
            ${novel.status === "published" ? `
              <div class="row mt-2 text-muted" style="font-size: 0.9rem;">
                <span>👁 ${novel.views || 0}</span>
                <span>👍 ${novel.likes || 0}</span>
                <span>👎 ${novel.dislikes || 0}</span>
              </div>` : ""}
          </div>
        </div>
      </div>

      <div class="grid cols-2 mt-3">
        <div class="card">
          <div class="card-header">
            <h3>الفصول (${chapters.length})</h3>
            ${isOwner() ? '<button class="btn sm" id="newChapterBtn">+ فصل جديد</button>' : ""}
          </div>
          <div id="chapterList"></div>
          ${isOwner() ? `<div class="mt-2"><button class="btn secondary block" id="aiPlotBtn">✨ توليد مخطط للرواية بالذكاء الاصطناعي</button></div>` : ""}
        </div>

        <div class="card">
          <div class="card-header">
            <h3>الشخصيات (${characters.length})</h3>
            ${isOwner() ? '<button class="btn sm" id="newCharBtn">+ شخصية</button>' : ""}
          </div>
          <div id="characterList"></div>
        </div>
      </div>
    `;

    renderChapters();
    renderCharacters();

    if (isOwner()) {
      document.getElementById("newChapterBtn").onclick = openNewChapter;
      document.getElementById("newCharBtn").onclick = openNewCharacter;
      document.getElementById("aiPlotBtn").onclick = generatePlot;
      document.getElementById("editBtn").onclick = openEditNovel;
      document.getElementById("coverBtn").onclick = openCoverGen;
      const pubBtn = document.getElementById("publishBtn");
      const unpubBtn = document.getElementById("unpublishBtn");
      if (pubBtn) pubBtn.onclick = () => togglePublish("published");
      if (unpubBtn) unpubBtn.onclick = () => togglePublish("draft");
    }
  }

  function renderChapters() {
    const el = document.getElementById("chapterList");
    if (!chapters.length) {
      el.innerHTML = '<p class="text-muted text-center" style="padding: 1rem;">لا توجد فصول بعد.</p>';
      return;
    }
    el.innerHTML = chapters.map(c => `
      <div class="chapter-row" data-id="${c.id}" style="cursor:pointer;">
        <div class="num">${c.sequenceNumber}</div>
        <div class="meta">
          <div class="title">${app.esc(c.title)}</div>
          <div class="outline">${app.esc(c.outline || (c.content ? c.content.slice(0, 80) + "..." : "لا يوجد ملخص"))}</div>
        </div>
        ${isOwner() ? `<button class="btn ghost sm danger" data-action="del-chapter" data-id="${c.id}">🗑</button>` : ""}
      </div>
    `).join("");
    el.querySelectorAll(".chapter-row").forEach(row => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("[data-action]")) return;
        if (isOwner()) window.location.href = `editor.html?id=${row.dataset.id}`;
        else window.location.href = `read.html?id=${row.dataset.id}`;
      });
    });
    el.querySelectorAll('[data-action="del-chapter"]').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        if (!confirm("حذف هذا الفصل؟")) return;
        try { await api.del("/api/chapters/" + btn.dataset.id); app.toast("تم", "success"); loadAll(); }
        catch (err) { app.toast(err.message, "error"); }
      };
    });
  }

  function renderCharacters() {
    const el = document.getElementById("characterList");
    if (!characters.length) {
      el.innerHTML = '<p class="text-muted text-center" style="padding: 1rem;">لا توجد شخصيات بعد.</p>';
      return;
    }
    el.innerHTML = `<div class="grid" style="gap: 0.6rem;">${characters.map(c => `
      <div class="character-card">
        <div class="row between">
          <div>
            <strong>${app.esc(c.name)}</strong>
            <span class="role" style="margin-right: 0.5rem;">${app.esc(c.role)}</span>
          </div>
          ${isOwner() ? `<button class="btn ghost sm danger" data-del-char="${c.id}">🗑</button>` : ""}
        </div>
        ${c.description ? `<p class="text-muted mt-1" style="font-size: 0.88rem; margin: 0.4rem 0 0;">${app.esc(c.description)}</p>` : ""}
      </div>`).join("")}</div>`;
    el.querySelectorAll("[data-del-char]").forEach(btn => {
      btn.onclick = async () => {
        if (!confirm("حذف هذه الشخصية؟")) return;
        try { await api.del("/api/characters/" + btn.dataset.delChar); app.toast("تم", "success"); loadAll(); }
        catch (err) { app.toast(err.message, "error"); }
      };
    });
  }

  function openNewChapter() {
    const m = app.showModal(`
      <h3>فصل جديد</h3>
      <form id="f">
        <div class="field"><label>عنوان الفصل</label><input class="input" name="title" required /></div>
        <div class="field"><label>ملخص الفصل (اختياري)</label><textarea class="textarea" name="outline" placeholder="ماذا يحدث في هذا الفصل؟"></textarea></div>
        <div class="modal-actions">
          <button type="button" class="btn secondary" id="x">إلغاء</button>
          <button type="submit" class="btn">إنشاء</button>
        </div>
      </form>`);
    m.modal.querySelector("#x").onclick = m.close;
    m.modal.querySelector("#f").onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        const c = await api.post(`/api/novels/${id}/chapters`, body);
        m.close();
        window.location.href = `editor.html?id=${c.id}`;
      } catch (err) { app.toast(err.message, "error"); }
    };
  }

  function openNewCharacter() {
    const m = app.showModal(`
      <h3>شخصية جديدة</h3>
      <form id="f">
        <div class="field"><label>الاسم</label><input class="input" name="name" required /></div>
        <div class="field"><label>الدور</label>
          <select class="select" name="role" required>
            <option value="بطل">بطل</option>
            <option value="بطلة">بطلة</option>
            <option value="مساعد">مساعد</option>
            <option value="خصم">خصم</option>
            <option value="ثانوي">ثانوي</option>
          </select>
        </div>
        <div class="field"><label>الوصف</label><textarea class="textarea" name="description" placeholder="من هذه الشخصية؟"></textarea></div>
        <div class="modal-actions">
          <button type="button" class="btn secondary" id="x">إلغاء</button>
          <button type="submit" class="btn">إضافة</button>
        </div>
      </form>`);
    m.modal.querySelector("#x").onclick = m.close;
    m.modal.querySelector("#f").onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await api.post(`/api/novels/${id}/characters`, body);
        m.close();
        app.toast("تمت الإضافة", "success");
        loadAll();
      } catch (err) { app.toast(err.message, "error"); }
    };
  }

  function openEditNovel() {
    const m = app.showModal(`
      <h3>تعديل بيانات الرواية</h3>
      <form id="f">
        <div class="field"><label>العنوان</label><input class="input" name="title" required value="${app.esc(novel.title)}" /></div>
        <div class="field"><label>التصنيف</label><input class="input" name="genre" required value="${app.esc(novel.genre)}" /></div>
        <div class="field"><label>الملخص</label><textarea class="textarea" name="synopsis">${app.esc(novel.synopsis || "")}</textarea></div>
        <div class="modal-actions">
          <button type="button" class="btn secondary" id="x">إلغاء</button>
          <button type="submit" class="btn">حفظ</button>
        </div>
      </form>`);
    m.modal.querySelector("#x").onclick = m.close;
    m.modal.querySelector("#f").onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await api.put("/api/novels/" + id, body);
        m.close(); app.toast("تم الحفظ", "success"); loadAll();
      } catch (err) { app.toast(err.message, "error"); }
    };
  }

  async function togglePublish(status) {
    try {
      await api.put("/api/novels/" + id, { status });
      app.toast(status === "published" ? "تم النشر للعامة" : "تم سحب النشر", "success");
      loadAll();
    } catch (err) { app.toast(err.message, "error"); }
  }

  function openCoverGen() {
    const defaultDesc = `Book cover for "${novel.title}" — ${novel.genre}${novel.synopsis ? ". " + novel.synopsis : ""}`;
    const m = app.showModal(`
      <h3>توليد غلاف للرواية</h3>
      <p class="text-muted">سيتم توليد الغلاف بناءً على نفس الوصف الذي تكتبه. يمكنك تخصيصه كما تريد.</p>
      <form id="f">
        <div class="field"><label>وصف الغلاف</label>
          <textarea class="textarea" name="description" required style="min-height: 120px;">${app.esc(defaultDesc)}</textarea>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn secondary" id="x">إلغاء</button>
          <button type="submit" class="btn" id="go">🎨 توليد</button>
        </div>
      </form>
      <div id="result"></div>`);
    m.modal.querySelector("#x").onclick = m.close;
    m.modal.querySelector("#f").onsubmit = async (e) => {
      e.preventDefault();
      const desc = e.target.elements.description.value;
      const btn = m.modal.querySelector("#go");
      const res = m.modal.querySelector("#result");
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> جاري التوليد...';
      res.innerHTML = '<div class="alert info">قد يستغرق التوليد 20-40 ثانية...</div>';
      try {
        const r = await api.post("/api/ai/generate-image", { description: desc });
        res.innerHTML = `
          <img src="${app.esc(api.fileUrl(r.url))}" alt="" style="width: 100%; border-radius: var(--radius); margin-top: 1rem;" />
          <button class="btn block mt-2" id="useBtn">استخدام كغلاف للرواية</button>`;
        m.modal.querySelector("#useBtn").onclick = async () => {
          try {
            await api.put("/api/novels/" + id, { coverUrl: r.url });
            m.close(); app.toast("تم تعيين الغلاف", "success"); loadAll();
          } catch (err) { app.toast(err.message, "error"); }
        };
      } catch (err) {
        res.innerHTML = `<div class="alert error">${app.esc(err.message)}</div>`;
      } finally {
        btn.disabled = false; btn.innerHTML = '🎨 توليد';
      }
    };
  }

  async function generatePlot() {
    if (!confirm("سيقوم الذكاء الاصطناعي باقتراح حبكة + شخصيات + فصول لروايتك. الإضافات الجديدة فقط ستُحفظ. هل تريد المتابعة؟")) return;
    const btn = document.getElementById("aiPlotBtn");
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> جاري التوليد...';
    try {
      const r = await api.post("/api/ai/generate-plot", { genre: novel.genre, theme: novel.synopsis });
      // Update synopsis with generated plot
      if (r.plot && !novel.synopsis) {
        await api.put("/api/novels/" + id, { synopsis: r.plot });
      }
      // Add characters
      for (const c of (r.characters || [])) {
        try { await api.post(`/api/novels/${id}/characters`, c); } catch {}
      }
      // Add chapters
      const startSeq = chapters.length;
      let i = 1;
      for (const ch of (r.chapters || [])) {
        try {
          await api.post(`/api/novels/${id}/chapters`, {
            title: ch.title || `الفصل ${startSeq + i}`,
            outline: ch.outline || "",
            sequenceNumber: startSeq + i,
          });
          i++;
        } catch {}
      }
      app.toast("تمت إضافة المخطط", "success");
      loadAll();
    } catch (err) {
      app.toast(err.message, "error");
    } finally {
      btn.disabled = false; btn.innerHTML = '✨ توليد مخطط للرواية بالذكاء الاصطناعي';
    }
  }

  loadAll();
})();
