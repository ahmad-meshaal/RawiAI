(async function () {
  await app.renderHeader();
  const me = await app.requireAuth();
  if (!me) return;

  const id = Number(app.qp("id"));
  const content = document.getElementById("content");
  if (!id) { content.innerHTML = '<div class="alert error">فصل غير محدد</div>'; return; }

  let chapter = null, novel = null;

  async function load() {
    try {
      chapter = await api.get("/api/chapters/" + id);
      novel = await api.get("/api/novels/" + chapter.novelId);
      if (novel.authorId !== me.id) {
        content.innerHTML = `<div class="alert error">هذه الرواية ليست ملكك. لا يمكن تعديل فصولها.</div>
          <a href="novel.html?id=${novel.id}" class="btn secondary mt-2">عرض الرواية فقط</a>`;
        return;
      }
      render();
    } catch (err) {
      content.innerHTML = `<div class="alert error">${app.esc(err.message)}</div>`;
    }
  }

  function render() {
    content.innerHTML = `
      <a href="novel.html?id=${novel.id}" class="text-muted">← ${app.esc(novel.title)}</a>
      <div class="card mt-2">
        <div class="row between mb-2" style="gap: 1rem; align-items: stretch;">
          <div style="flex: 1;">
            <input id="titleInput" class="input" style="font-size: 1.4rem; font-weight: 700; font-family: var(--font-serif);" value="${app.esc(chapter.title)}" />
          </div>
          <div class="row gap-sm">
            <button class="btn secondary" id="aiBtn">✨ توليد بالذكاء الاصطناعي</button>
            <button class="btn secondary" id="imgBtn">🖼 صورة للفصل</button>
            <button class="btn" id="saveBtn">💾 حفظ</button>
          </div>
        </div>
        <div class="field">
          <label>ملخص الفصل (يساعد الذكاء الاصطناعي)</label>
          <textarea id="outline" class="textarea" style="min-height: 80px;">${app.esc(chapter.outline || "")}</textarea>
        </div>
        <div class="editor-meta mb-1">
          <span id="charCount">0 حرف</span>
          <span id="status" class="text-muted">— لم تُحفظ</span>
        </div>
        <textarea id="editor" class="editor-textarea" placeholder="ابدأ الكتابة هنا...">${app.esc(chapter.content || "")}</textarea>
      </div>
      <div id="imgBox"></div>
    `;
    const editor = document.getElementById("editor");
    const counter = document.getElementById("charCount");
    const status = document.getElementById("status");
    function updCount() { counter.textContent = `${editor.value.length} حرف`; }
    editor.addEventListener("input", () => { updCount(); status.textContent = "— تغييرات غير محفوظة"; });
    document.getElementById("outline").addEventListener("input", () => status.textContent = "— تغييرات غير محفوظة");
    document.getElementById("titleInput").addEventListener("input", () => status.textContent = "— تغييرات غير محفوظة");
    updCount();

    document.getElementById("saveBtn").onclick = save;
    document.getElementById("aiBtn").onclick = aiGenerate;
    document.getElementById("imgBtn").onclick = aiImage;

    // Auto-save every 30s if there are changes
    let lastSaved = JSON.stringify({ t: chapter.title, o: chapter.outline, c: chapter.content });
    setInterval(async () => {
      const cur = JSON.stringify({
        t: document.getElementById("titleInput").value,
        o: document.getElementById("outline").value,
        c: editor.value,
      });
      if (cur !== lastSaved) {
        try { await save(true); lastSaved = cur; } catch {}
      }
    }, 30000);

    // Save on Ctrl+S
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); save(); }
    });

    async function save(silent) {
      const status = document.getElementById("status");
      const body = {
        title: document.getElementById("titleInput").value.trim() || "بدون عنوان",
        outline: document.getElementById("outline").value,
        content: editor.value,
      };
      status.innerHTML = '<span class="spinner"></span> جاري الحفظ...';
      try {
        await api.put("/api/chapters/" + id, body);
        chapter.title = body.title; chapter.outline = body.outline; chapter.content = body.content;
        status.textContent = "✓ تم الحفظ";
        if (!silent) app.toast("تم الحفظ", "success");
      } catch (err) {
        status.textContent = "✗ " + err.message;
        if (!silent) app.toast(err.message, "error");
      }
    }

    async function aiGenerate() {
      if (editor.value.trim() && !confirm("سيتم استبدال النص الحالي بنص جديد مولّد. متابعة؟")) return;
      const btn = document.getElementById("aiBtn");
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> جاري التوليد...';
      app.toast("قد يستغرق التوليد دقيقة...", "info");
      try {
        const r = await api.post("/api/ai/generate-chapter", {
          chapterId: id,
          chapterTitle: document.getElementById("titleInput").value,
          outline: document.getElementById("outline").value,
        });
        editor.value = r.content;
        updCount();
        app.toast(`تم توليد ${r.length} حرف`, "success");
        document.getElementById("status").textContent = "✓ تم الحفظ تلقائياً";
        chapter.content = r.content;
      } catch (err) {
        app.toast(err.message, "error");
      } finally {
        btn.disabled = false; btn.innerHTML = '✨ توليد بالذكاء الاصطناعي';
      }
    }

    async function aiImage() {
      // Use the chapter's outline (or content) as the image description — same description.
      const desc = document.getElementById("outline").value
        || editor.value.slice(0, 1000)
        || document.getElementById("titleInput").value;
      if (!desc) { app.toast("اكتب ملخص الفصل أو شيئاً من النص أولاً", "error"); return; }
      const box = document.getElementById("imgBox");
      box.innerHTML = '<div class="card mt-3"><div class="alert info">جاري توليد الصورة بنفس الوصف... قد يستغرق 20-40 ثانية.</div></div>';
      try {
        const r = await api.post("/api/ai/generate-image", { description: desc });
        box.innerHTML = `
          <div class="card mt-3">
            <h3>صورة للفصل</h3>
            <p class="text-muted" style="font-size: 0.85rem;">الوصف المُستخدم: ${app.esc(r.description.slice(0, 200))}${r.description.length > 200 ? "..." : ""}</p>
            <img src="${app.esc(api.fileUrl(r.url))}" alt="" style="width: 100%; max-width: 600px; border-radius: var(--radius); display: block; margin: 0 auto;" />
            <p class="text-muted text-center mt-2"><a href="${app.esc(api.fileUrl(r.url))}" target="_blank">فتح في نافذة جديدة</a></p>
          </div>`;
      } catch (err) {
        box.innerHTML = `<div class="alert error mt-3">${app.esc(err.message)}</div>`;
      }
    }
  }

  load();
})();
