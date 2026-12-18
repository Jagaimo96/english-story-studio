const DB_NAME = "english-story-studio";
const DB_VERSION = 1;
const STORE_NAME = "records";
const LEDGER_CATEGORIES = ["人物", "場所・勢力", "アイテム・能力", "出来事・歴史", "伏線・制約ルール"];

let db;
let projects = [];
let state;
let saveTimer;
let autoOutlineRunning = false;
let deferredInstallPrompt = null;
const settings = {
  apiKey: sessionStorage.getItem("english-story-studio-api-key") || "",
  model: localStorage.getItem("english-story-studio-model") || "gemini-2.5-flash"
};
const AVAILABLE_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite"];

const $ = id => document.getElementById(id);

function createEmptyStory(title = "無題の物語") {
  return {
    id: `story_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    title,
    heroName: "",
    heroPersonality: "",
    worldSetting: "",
    heroImageBase64: "",
    heroImageMime: "",
    outlines: Array.from({ length: 100 }, (_, index) => ({ chapter: index + 1, title: "", summary: "" })),
    bodies: {},
    ledger: [],
    updatedAt: new Date().toISOString()
  };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("ブラウザ内データベースを開けませんでした。"));
  });
}

function readRecord(key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(key);
    request.onsuccess = () => resolve(request.result?.value);
    request.onerror = () => reject(request.error || new Error("保存データを読み込めませんでした。"));
  });
}

function writeRecords(records) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    records.forEach(record => store.put(record));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("保存に失敗しました。"));
    transaction.onabort = () => reject(transaction.error || new Error("保存が中断されました。"));
  });
}

async function initialize() {
  try {
    db = await openDatabase();
    projects = (await readRecord("projects")) || [];
    if (!Array.isArray(projects)) projects = [];
    if (!projects.length) projects = [createEmptyStory("最初の物語")];
    const activeId = await readRecord("activeProjectId");
    state = projects.find(project => project.id === activeId) || projects[0];
    settings.apiKey = sessionStorage.getItem("english-story-studio-api-key") || "";
    $("apiKey").value = settings.apiKey;
    if (!AVAILABLE_MODELS.includes(settings.model)) settings.model = AVAILABLE_MODELS[0];
    $("modelSelect").value = settings.model;
    loadStoryIntoForm();
    renderProjects();
    registerPwa();
    setStatus("準備完了。Gemini APIキーを設定するか、物語の初期設定を入力してください。");
  } catch (error) {
    $("saveStatus").textContent = "保存機能を利用できません";
    setStatus(`初期化エラー: ${error.message}`);
    console.error(error);
  }
}

function collectForm() {
  if (!state) return;
  state.title = $("storyTitle").value;
  state.heroName = $("heroName").value;
  state.heroPersonality = $("heroPersonality").value;
  state.worldSetting = $("worldSetting").value;
  state.updatedAt = new Date().toISOString();
  settings.model = $("modelSelect").value;
}

function persist() {
  collectForm();
  $("saveStatus").textContent = "保存中…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveCurrentState().catch(error => {
      $("saveStatus").textContent = "保存エラー";
      setStatus(`保存エラー: ${error.message}`);
      console.error(error);
    });
  }, 250);
}

async function saveCurrentState() {
  if (!db || !state) return;
  collectForm();
  const index = projects.findIndex(project => project.id === state.id);
  if (index < 0) projects.push(state);
  else projects[index] = state;
  localStorage.setItem("english-story-studio-model", settings.model);
  await writeRecords([
    { key: "projects", value: projects },
    { key: "activeProjectId", value: state.id }
  ]);
  $("saveStatus").textContent = "保存済み";
  renderProjects();
}

function setStatus(message) {
  $("statusText").textContent = message;
}

function loadStoryIntoForm() {
  $("storyTitle").value = state.title || "";
  $("heroName").value = state.heroName || "";
  $("heroPersonality").value = state.heroPersonality || "";
  $("worldSetting").value = state.worldSetting || "";
  renderHeroImage();
  renderOutlines();
  renderChapterOptions();
  renderLedger();
}

function renderProjects() {
  const select = $("projectSelect");
  select.replaceChildren();
  projects.forEach((project, index) => {
    const option = document.createElement("option");
    option.value = project.id;
    const count = (project.outlines || []).filter(outline => outline.summary?.trim()).length;
    option.textContent = `${project.title?.trim() || `無題の物語 ${index + 1}`}（${count}/100章）`;
    select.append(option);
  });
  if (state) select.value = state.id;
  $("projectCount").textContent = `${projects.length} 作品`;
}

function switchProject(id) {
  if (id === state.id) return;
  clearTimeout(saveTimer);
  saveCurrentState().then(() => {
    const target = projects.find(project => project.id === id);
    if (!target) return;
    state = target;
    loadStoryIntoForm();
    renderProjects();
    setStatus(`「${state.title || "無題の物語"}」に切り替えました。`);
  }).catch(error => setStatus(`保存エラー: ${error.message}`));
}

async function createProject() {
  collectForm();
  await saveCurrentState();
  const title = window.prompt("新しい物語のタイトル：", `新しい物語 ${projects.length + 1}`);
  if (title === null) return;
  state = createEmptyStory(title.trim() || `新しい物語 ${projects.length + 1}`);
  projects.push(state);
  await saveCurrentState();
  loadStoryIntoForm();
  renderProjects();
  switchTab("setup");
  setStatus(`新しい物語「${state.title}」を作成しました。`);
}

async function duplicateProject() {
  collectForm();
  const copy = structuredClone(state);
  copy.id = `story_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  copy.title = `${state.title || "無題の物語"}（コピー）`;
  copy.updatedAt = new Date().toISOString();
  projects.push(copy);
  state = copy;
  await saveCurrentState();
  loadStoryIntoForm();
  setStatus(`「${copy.title}」を複製しました。`);
}

async function deleteProject() {
  if (projects.length < 2) {
    window.alert("最後の1作品は削除できません。");
    return;
  }
  if (!window.confirm(`「${state.title || "無題の物語"}」を削除しますか？この操作は取り消せません。`)) return;
  projects = projects.filter(project => project.id !== state.id);
  state = projects[0];
  await saveCurrentState();
  loadStoryIntoForm();
  setStatus("物語を削除しました。");
}

function switchTab(tab) {
  document.querySelectorAll(".tab").forEach(button => button.classList.toggle("active", button.dataset.tab === tab));
  document.querySelectorAll(".panel").forEach(panel => panel.classList.toggle("active", panel.id === `panel-${tab}`));
  if (tab === "write") {
    renderChapterOptions();
    loadChapterBody();
  }
}

function renderHeroImage() {
  const preview = $("imagePreview");
  preview.replaceChildren();
  if (!state.heroImageBase64) {
    const message = document.createElement("span");
    message.className = "muted";
    message.textContent = "画像はまだ選択されていません";
    preview.append(message);
    return;
  }
  const image = document.createElement("img");
  image.src = `data:${state.heroImageMime || "image/png"};base64,${state.heroImageBase64}`;
  image.alt = "主人公";
  preview.append(image);
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("画像ファイルを読み込めませんでした。"));
    reader.readAsDataURL(file);
  });
}

async function handleImageUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    window.alert("PNG、JPG、WebP形式の画像を選択してください。");
    event.target.value = "";
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    window.alert("画像は5MB以下のファイルを選択してください。");
    event.target.value = "";
    return;
  }
  try {
    const dataUrl = await fileToDataUrl(file);
    state.heroImageBase64 = dataUrl.split(",")[1];
    state.heroImageMime = file.type;
    renderHeroImage();
    persist();
    setStatus("主人公の画像を保存しました。");
  } catch (error) {
    window.alert(error.message);
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function safeParseJSON(raw) {
  const cleaned = String(raw || "").replace(/```(?:json)?/gi, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.search(/[\[{]/);
    if (start < 0) throw new Error("AIの応答からJSONを読み取れませんでした。");
    const opener = cleaned[start];
    const closer = opener === "{" ? "}" : "]";
    const end = cleaned.lastIndexOf(closer);
    if (end <= start) throw new Error("AIの応答にJSONの終端がありません。");
    return JSON.parse(cleaned.slice(start, end + 1));
  }
}

async function callGemini(prompt, { image = false, json = false } = {}) {
  const apiKey = $("apiKey").value.trim() || settings.apiKey;
  if (!apiKey) throw new Error("Gemini APIキーを入力してください。");
  settings.apiKey = apiKey;
  sessionStorage.setItem("english-story-studio-api-key", apiKey);
  settings.model = $("modelSelect").value;
  const parts = [];
  if (image && state.heroImageBase64) {
    parts.push({ inline_data: { mime_type: state.heroImageMime || "image/png", data: state.heroImageBase64 } });
  }
  parts.push({ text: prompt });
  const generationConfig = { temperature: json ? 0.4 : 0.8, maxOutputTokens: 8192 };
  if (json) generationConfig.responseMimeType = "application/json";
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts }], generationConfig })
    }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || `Gemini APIエラー (${response.status})`);
  const result = data.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("\n").trim();
  if (!result) throw new Error(data.promptFeedback?.blockReason || "Geminiから空の応答が返されました。");
  return result;
}

function formatLedger() {
  return state.ledger.length
    ? state.ledger.map(item => `- [${item.category}] ${item.name}: ${item.detail}`).join("\n")
    : "（登録項目なし）";
}

async function extractInitialLedger() {
  collectForm();
  setStatus("画像と初期設定を分析しています…");
  try {
    const raw = await callGemini(`
あなたは長編小説の編集者です。主人公の画像と日本語設定から、物語の整合性を保つ設定台帳を作ってください。
必ずJSON配列のみを返してください。各要素は {"category":"人物","name":"名称","detail":"具体的な設定"} の形式です。
categoryは「人物」「場所・勢力」「アイテム・能力」「出来事・歴史」「伏線・制約ルール」のいずれか。
【タイトル】${state.title}
【主人公】${state.heroName}
【性格・目的・能力】${state.heroPersonality}
【世界観・ルール】${state.worldSetting}
    `.trim(), { image: true, json: true });
    const entries = safeParseJSON(raw);
    if (!Array.isArray(entries)) throw new Error("AIの応答はJSON配列ではありません。");
    state.ledger.push(...entries.map(normalizeLedgerEntry));
    await saveCurrentState();
    renderLedger();
    setStatus(`設定台帳に${entries.length}件追加しました。`);
  } catch (error) {
    setStatus(`台帳の初期構築に失敗しました: ${error.message}`);
  }
}

function normalizeLedgerEntry(entry) {
  return {
    id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    category: LEDGER_CATEGORIES.includes(entry?.category) ? entry.category : "人物",
    name: String(entry?.name || "名称未設定"),
    detail: String(entry?.detail || "")
  };
}

function renderOutlines() {
  const list = $("outlineList");
  list.replaceChildren();
  const doneCount = state.outlines.filter(outline => outline.summary?.trim()).length;
  $("outlineProgress").textContent = `作成済み: ${doneCount} / 100`;
  state.outlines.forEach(outline => {
    const complete = Boolean(outline.summary?.trim());
    const card = document.createElement("article");
    card.className = `chapter-card${complete ? " done" : ""}`;
    const heading = document.createElement("div");
    heading.className = "chapter-heading";
    const chapter = document.createElement("strong");
    chapter.textContent = `第${outline.chapter}章`;
    const badge = document.createElement("span");
    badge.className = `badge ${complete ? "done" : "pending"}`;
    badge.textContent = complete ? "作成済" : "未作成";
    heading.append(chapter, badge);
    const title = document.createElement("div");
    title.className = "chapter-title";
    title.textContent = outline.title || "（タイトル未生成）";
    const summary = document.createElement("div");
    summary.className = "chapter-summary";
    summary.textContent = outline.summary || "まだあらすじがありません。";
    const actions = document.createElement("div");
    actions.className = "chapter-actions";
    const open = document.createElement("button");
    open.className = "button button-muted";
    open.textContent = "本文タブへ";
    open.addEventListener("click", () => {
      switchTab("write");
      $("writeChapter").value = String(outline.chapter);
      loadChapterBody();
    });
    const regenerate = document.createElement("button");
    regenerate.className = "button button-muted";
    regenerate.textContent = "再生成";
    regenerate.addEventListener("click", () => {
      $("targetChapter").value = String(outline.chapter);
      generateOutlineForChapter(outline.chapter);
    });
    actions.append(open, regenerate);
    card.append(heading, title, summary, actions);
    list.append(card);
  });
}

function previousSummaries(chapter) {
  return state.outlines
    .slice(Math.max(0, chapter - 6), chapter - 1)
    .filter(outline => outline.summary)
    .map(outline => `第${outline.chapter}章「${outline.title}」: ${outline.summary}`)
    .join("\n");
}

async function generateOutlineForChapter(chapter) {
  chapter = Math.max(1, Math.min(100, Number(chapter) || 1));
  collectForm();
  setStatus(`第${chapter}章のあらすじを生成しています…`);
  try {
    const raw = await callGemini(`
全100章の長編英語物語の第${chapter}章のあらすじを日本語で作成してください。
全体の流れ: 1〜25章は導入と旅立ち、26〜50章は試練と中盤の転換、51〜75章は喪失・再生と真実、76〜100章は決戦と結末。
【物語タイトル】${state.title}
【主人公】${state.heroName}
【性格・目的・能力】${state.heroPersonality}
【世界観】${state.worldSetting}
【設定台帳】\n${formatLedger()}
【直近の章】\n${previousSummaries(chapter) || "（第1章）"}
JSONのみを返してください: {"title":"章タイトル","summary":"具体的なあらすじ（日本語200〜350文字）"}
    `.trim(), { image: chapter === 1, json: true });
    const parsed = safeParseJSON(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("AIの応答形式が正しくありません。");
    state.outlines[chapter - 1] = {
      chapter,
      title: String(parsed.title || `Chapter ${chapter}`),
      summary: String(parsed.summary || "")
    };
    await saveCurrentState();
    renderOutlines();
    renderChapterOptions();
    setStatus(`第${chapter}章のあらすじを生成しました。`);
    return true;
  } catch (error) {
    setStatus(`第${chapter}章の生成エラー: ${error.message}`);
    return false;
  }
}

function renderChapterOptions() {
  const select = $("writeChapter");
  const previous = select.value || "1";
  select.replaceChildren();
  state.outlines.forEach(outline => {
    const option = document.createElement("option");
    option.value = String(outline.chapter);
    option.textContent = `第${outline.chapter}章: ${outline.title || "未題"} (${countWords(state.bodies[outline.chapter] || "").toLocaleString()} words)`;
    select.append(option);
  });
  select.value = previous;
  loadChapterBody();
}

function loadChapterBody() {
  if (!state) return;
  const chapter = $("writeChapter").value || "1";
  const body = state.bodies[chapter] || "";
  $("chapterBody").value = body;
  updateWordCount(body);
}

function countWords(text) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function updateWordCount(text) {
  $("wordCount").textContent = `${countWords(text).toLocaleString()} words`;
}

function currentChapter() {
  return Number($("writeChapter").value) || 1;
}

async function generatePart(partNumber = null, totalParts = 5) {
  const chapter = currentChapter();
  const outline = state.outlines[chapter - 1];
  if (!outline?.summary) throw new Error(`先に第${chapter}章のあらすじを作成してください。`);
  const currentText = state.bodies[chapter] || "";
  const label = partNumber ? `Part ${partNumber}/${totalParts}` : "continuation";
  setStatus(`第${chapter}章の英語本文（${label}）を生成しています…`);
  const chunk = await callGemini(`
You are an acclaimed fantasy novelist writing immersive literary English. Write approximately 2,000 English words for Chapter ${chapter}: "${outline.title}" (${label}).
Maintain strict consistency with the Setting Ledger. Write only novel prose in English, with no meta-commentary or part headings.
Story: ${state.title}
Protagonist: ${state.heroName}
Personality, goals, abilities: ${state.heroPersonality}
World: ${state.worldSetting}
Setting ledger:\n${formatLedger()}
Chapter outline:\n${outline.summary}
Previous ending (continue seamlessly):\n${currentText.slice(-2500) || `(Start of Chapter ${chapter})`}
Use vivid sensory detail, internal thought, meaningful dialogue, and natural pacing.
  `.trim());
  const updated = currentText ? `${currentText.trim()}\n\n${chunk.trim()}` : chunk.trim();
  state.bodies[chapter] = updated;
  $("chapterBody").value = updated;
  updateWordCount(updated);
  await saveCurrentState();
  renderChapterOptions();
  setStatus(`第${chapter}章に追記しました。合計 ${countWords(updated).toLocaleString()} words`);
}

async function generateFiveParts() {
  const chapter = currentChapter();
  if (!state.outlines[chapter - 1]?.summary) {
    setStatus(`先に第${chapter}章のあらすじを作成してください。`);
    return;
  }
  $("generateNovel").disabled = true;
  try {
    for (let part = 1; part <= 5; part++) {
      await generatePart(part, 5);
      if (part < 5) await new Promise(resolve => setTimeout(resolve, 1200));
    }
    setStatus(`第${chapter}章の本文生成が完了しました。`);
  } catch (error) {
    setStatus(`本文生成を中断しました: ${error.message}`);
  } finally {
    $("generateNovel").disabled = false;
  }
}

async function updateLedgerFromChapter() {
  const chapter = currentChapter();
  const body = state.bodies[chapter] || "";
  if (!body.trim()) {
    setStatus("この章の本文がありません。");
    return;
  }
  setStatus(`第${chapter}章から新しい設定を抽出しています…`);
  try {
    const raw = await callGemini(`
以下の英語小説本文から、設定台帳に追加すべき新登場の人物・場所・アイテム・重要な出来事・状態変化・伏線を抽出してください。
既存項目と重複する内容は除き、新しい事実のみ日本語で返してください。
JSON配列のみ: [{"category":"人物","name":"名称","detail":"第${chapter}章での事実"}]
categoryは「人物」「場所・勢力」「アイテム・能力」「出来事・歴史」「伏線・制約ルール」のいずれか。
現在の台帳:\n${formatLedger()}
本文:\n${body.slice(0, 28000)}
    `.trim(), { json: true });
    const entries = safeParseJSON(raw);
    if (!Array.isArray(entries)) throw new Error("AIの応答はJSON配列ではありません。");
    state.ledger.push(...entries.map(normalizeLedgerEntry));
    await saveCurrentState();
    renderLedger();
    setStatus(entries.length ? `設定台帳に${entries.length}件追加しました。` : "新たに追加する設定項目はありませんでした。");
  } catch (error) {
    setStatus(`台帳更新エラー: ${error.message}`);
  }
}

function renderLedger() {
  const tbody = $("ledgerRows");
  tbody.replaceChildren();
  if (!state.ledger.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 4;
    cell.className = "empty-row";
    cell.textContent = "まだ登録がありません。初期構築するか、上から手動で追加してください。";
    row.append(cell);
    tbody.append(row);
    return;
  }
  state.ledger.forEach(item => {
    const row = document.createElement("tr");
    const category = document.createElement("td");
    category.textContent = item.category;
    const name = document.createElement("td");
    name.textContent = item.name;
    const detail = document.createElement("td");
    detail.className = "detail";
    detail.textContent = item.detail;
    const action = document.createElement("td");
    const remove = document.createElement("button");
    remove.className = "button button-danger";
    remove.textContent = "削除";
    remove.addEventListener("click", async () => {
      state.ledger = state.ledger.filter(entry => entry.id !== item.id);
      renderLedger();
      await saveCurrentState();
    });
    action.append(remove);
    row.append(category, name, detail, action);
    tbody.append(row);
  });
}

function addLedgerEntry() {
  const name = $("ledgerName").value.trim();
  if (!name) {
    window.alert("項目名を入力してください。");
    return;
  }
  state.ledger.push({
    id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    category: $("ledgerCategory").value,
    name,
    detail: $("ledgerDetail").value.trim()
  });
  $("ledgerName").value = "";
  $("ledgerDetail").value = "";
  renderLedger();
  persist();
}

function printManuscript(allChapters) {
  const chapters = allChapters
    ? state.outlines.filter(outline => state.bodies[outline.chapter]?.trim())
    : [state.outlines[currentChapter() - 1]].filter(outline => state.bodies[outline.chapter]?.trim());
  if (!chapters.length) {
    window.alert("印刷できる本文がありません。");
    return;
  }
  const printArea = $("printArea");
  printArea.innerHTML = `<h1>${escapeHtml(state.title || "Untitled Novel")}</h1>` +
    chapters.map((outline, index) => `
      <section class="${index ? "page-break" : ""}">
        <h2>Chapter ${outline.chapter}: ${escapeHtml(outline.title || "")}</h2>
        <p>${escapeHtml(state.bodies[outline.chapter])}</p>
      </section>
    `).join("");
  window.print();
}

async function exportProject() {
  collectForm();
  await saveCurrentState();
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${(state.title || "story_project").replace(/[^a-zA-Z0-9_-]/g, "_")}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function validateImportedStory(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("JSONの形式が正しくありません。");
  const story = createEmptyStory(String(input.title || "読み込んだ物語"));
  story.heroName = String(input.heroName || "");
  story.heroPersonality = String(input.heroPersonality || "");
  story.worldSetting = String(input.worldSetting || "");
  story.heroImageBase64 = typeof input.heroImageBase64 === "string" ? input.heroImageBase64 : "";
  story.heroImageMime = typeof input.heroImageMime === "string" ? input.heroImageMime : "";
  if (Array.isArray(input.outlines) && input.outlines.length === 100) {
    story.outlines = input.outlines.map((outline, index) => ({
      chapter: index + 1,
      title: String(outline?.title || ""),
      summary: String(outline?.summary || "")
    }));
  }
  if (input.bodies && typeof input.bodies === "object" && !Array.isArray(input.bodies)) story.bodies = input.bodies;
  if (Array.isArray(input.ledger)) story.ledger = input.ledger.map(normalizeLedgerEntry);
  return story;
}

async function importProject(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  try {
    const imported = validateImportedStory(JSON.parse(await file.text()));
    collectForm();
    projects.push(imported);
    state = imported;
    await saveCurrentState();
    loadStoryIntoForm();
    renderProjects();
    setStatus(`「${imported.title}」を読み込みました。`);
  } catch (error) {
    window.alert(`JSONファイルを読み込めませんでした: ${error.message}`);
  }
}

async function saveSettings() {
  settings.apiKey = $("apiKey").value.trim();
  settings.model = $("modelSelect").value;
  if (settings.apiKey) sessionStorage.setItem("english-story-studio-api-key", settings.apiKey);
  else sessionStorage.removeItem("english-story-studio-api-key");
  localStorage.setItem("english-story-studio-model", settings.model);
  setStatus(settings.apiKey ? "APIキーをこのブラウザーセッションに保存しました。" : "APIキーを消去しました。");
}

async function toggleAutoOutline() {
  autoOutlineRunning = !autoOutlineRunning;
  $("autoOutline").textContent = autoOutlineRunning ? "連続生成を停止" : "連続生成を開始";
  while (autoOutlineRunning) {
    const next = state.outlines.find(outline => !outline.summary?.trim());
    if (!next) {
      autoOutlineRunning = false;
      $("autoOutline").textContent = "連続生成を開始";
      setStatus("全100章のあらすじを作成しました。");
      return;
    }
    const succeeded = await generateOutlineForChapter(next.chapter);
    if (!succeeded) {
      autoOutlineRunning = false;
      $("autoOutline").textContent = "連続生成を開始";
      return;
    }
    if (autoOutlineRunning) await new Promise(resolve => setTimeout(resolve, 1500));
  }
}

function registerPwa() {
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    navigator.serviceWorker.register("./sw.js").catch(error => {
      console.error("Service worker registration failed", error);
    });
  }
}

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  $("installApp").hidden = false;
});

$("installApp").addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  $("installApp").hidden = true;
});

document.querySelectorAll(".tab").forEach(button => button.addEventListener("click", () => switchTab(button.dataset.tab)));
["storyTitle", "heroName", "heroPersonality", "worldSetting", "modelSelect"].forEach(id => {
  $(id).addEventListener("input", persist);
  $(id).addEventListener("change", persist);
});
$("heroImage").addEventListener("change", handleImageUpload);
$("saveSettings").addEventListener("click", saveSettings);
$("projectSelect").addEventListener("change", event => switchProject(event.target.value));
$("newProject").addEventListener("click", () => createProject().catch(error => setStatus(`操作エラー: ${error.message}`)));
$("duplicateProject").addEventListener("click", () => duplicateProject().catch(error => setStatus(`複製エラー: ${error.message}`)));
$("deleteProject").addEventListener("click", () => deleteProject().catch(error => setStatus(`削除エラー: ${error.message}`)));
$("extractLedger").addEventListener("click", extractInitialLedger);
$("generateOutline").addEventListener("click", () => generateOutlineForChapter($("targetChapter").value));
$("generateNextOutline").addEventListener("click", () => {
  const next = state.outlines.find(outline => !outline.summary?.trim());
  if (next) generateOutlineForChapter(next.chapter);
  else setStatus("全100章のあらすじが作成済みです。");
});
$("autoOutline").addEventListener("click", toggleAutoOutline);
$("generateNovel").addEventListener("click", generateFiveParts);
$("generatePart").addEventListener("click", () => generatePart().catch(error => setStatus(`本文生成エラー: ${error.message}`)));
$("writeChapter").addEventListener("change", loadChapterBody);
$("chapterBody").addEventListener("input", () => {
  const chapter = currentChapter();
  state.bodies[chapter] = $("chapterBody").value;
  updateWordCount($("chapterBody").value);
  persist();
});
$("updateLedger").addEventListener("click", updateLedgerFromChapter);
$("addLedger").addEventListener("click", addLedgerEntry);
$("printChapter").addEventListener("click", () => printManuscript(false));
$("printAll").addEventListener("click", () => printManuscript(true));
$("exportProject").addEventListener("click", () => exportProject().catch(error => setStatus(`JSON保存エラー: ${error.message}`)));
$("importTrigger").addEventListener("click", () => $("importFile").click());
$("importFile").addEventListener("change", importProject);

initialize();
