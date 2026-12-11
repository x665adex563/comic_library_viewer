let libraryHandle = null;

async function getLibraryHandle() {
  const expectedName = viewerPath
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop();

  if (libraryHandle) {
    const permission = await libraryHandle.queryPermission({
      mode: "readwrite",
    });
    if (permission === "granted") return libraryHandle;
  }

  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("comic-viewer", 1);

    request.onupgradeneeded = () => {
      request.result.createObjectStore("settings");
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  const savedHandle = await new Promise((resolve, reject) => {
    const tx = db.transaction("settings", "readonly");
    const request = tx.objectStore("settings").get(viewerPath);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  if (savedHandle?.name === expectedName) {
    const permission = await savedHandle.queryPermission({ mode: "readwrite" });

    if (permission === "granted") {
      libraryHandle = savedHandle;
      db.close();
      return savedHandle;
    }
  }

  const handle = await window.showDirectoryPicker({
    id: "comic-library",
    mode: "readwrite",
    ...(savedHandle ? { startIn: savedHandle } : {}),
  });

  if (handle.name !== expectedName) {
    db.close();
    throw new Error(`請選擇漫畫庫資料夾：${expectedName}`);
  }

  await new Promise((resolve, reject) => {
    const tx = db.transaction("settings", "readwrite");
    tx.objectStore("settings").put(handle, viewerPath);

    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });

  db.close();
  libraryHandle = handle;
  return handle;
}

async function validateOutputFolder(handle) {
  try {
    await handle.getFileHandle(".snapshot.json");
    await handle.getFileHandle(`${handle.name}.html`);
  } catch {
    throw new Error("HTML 輸出資料夾驗證失敗");
  }
}

let projectRootHandle = null;

async function isProjectRoot(handle) {
  try {
    await handle.getDirectoryHandle("_comic_viewer_output");
    return true;
  } catch {
    return false;
  }
}

async function getProjectRootHandle(forceSelect = false) {
  if (projectRootHandle && !forceSelect) {
    const permission = await projectRootHandle.queryPermission({
      mode: "readwrite",
    });

    if (permission === "granted") return projectRootHandle;
  }

  let handle = await getStatusHandle();

  if (!forceSelect && handle?.name === projectName) {
    let permission = await handle.queryPermission({
      mode: "readwrite",
    });

    if (permission !== "granted") {
      permission = await handle.requestPermission({
        mode: "readwrite",
      });
    }

    if (permission === "granted" && (await isProjectRoot(handle))) {
      projectRootHandle = handle;
      return handle;
    }
  }

  alert(
    forceSelect
      ? `請重新選擇專案根目錄：${projectName}`
      : `請選擇專案根目錄：${projectName}`,
  );

  handle = await window.showDirectoryPicker({
    id: "comic-viewer",
    mode: "readwrite",
    ...(handle ? { startIn: handle } : {}),
  });

  if (handle.name !== projectName) {
    throw new Error(`請選擇正確的專案根目錄：${projectName}`);
  }

  if (!(await isProjectRoot(handle))) {
    throw new Error("選擇的資料夾缺少 _comic_viewer_output");
  }

  await saveStatusHandle(handle);
  projectRootHandle = handle;

  return handle;
}

async function getOutputFolderHandle() {
  const root = await getProjectRootHandle();
  const outputRoot = await root.getDirectoryHandle("_comic_viewer_output");

  const libraryName = viewerPath
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop();

  const output = await outputRoot.getDirectoryHandle(libraryName);

  await validateOutputFolder(output);

  return output;
}

async function ensureFolderPermissions() {
  const root = await getLibraryHandle();
  await getProjectRootHandle();
  await getOutputFolderHandle();

  return root;
}

const STATUS_DB_NAME = "comic-viewer";
const STATUS_STORE_NAME = "settings";
const STATUS_HANDLE_KEY = "comic-move-directory";

function openStatusDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(STATUS_DB_NAME, 1);

    request.onupgradeneeded = () => {
      request.result.createObjectStore(STATUS_STORE_NAME);
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveStatusHandle(handle) {
  const db = await openStatusDB();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STATUS_STORE_NAME, "readwrite");

    transaction.objectStore(STATUS_STORE_NAME).put(handle, STATUS_HANDLE_KEY);

    transaction.oncomplete = () => {
      db.close();
      resolve();
    };

    transaction.onerror = () => reject(transaction.error);
  });
}

async function getStatusHandle() {
  const db = await openStatusDB();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STATUS_STORE_NAME, "readonly");
    const request = transaction
      .objectStore(STATUS_STORE_NAME)
      .get(STATUS_HANDLE_KEY);

    request.onsuccess = () => {
      db.close();
      resolve(request.result);
    };

    request.onerror = () => reject(request.error);
  });
}

async function waitForComicMove(sourceParent, destination, name) {
  const timeout = 10 * 60 * 1000;
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeout) {
    let sourceExists = true;
    let destinationExists = true;

    try {
      await sourceParent.getDirectoryHandle(name);
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
      sourceExists = false;
    }

    try {
      await destination.getDirectoryHandle(name);
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
      destinationExists = false;
    }

    if (!sourceExists && destinationExists) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error("等待搬移逾時，請確認 EXE 是否成功執行");
}

async function scanDirectory(folder) {
  const folders = [];
  const images = [];
  const imageExts = /\.(jpg|jpeg|png|webp)$/i;

  for await (const [name, entry] of folder.entries()) {
    if (entry.kind !== "directory") continue;

    const imageFiles = [];

    for await (const [fileName, child] of entry.entries()) {
      if (child.kind === "file" && imageExts.test(fileName)) {
        imageFiles.push(fileName);
      }
    }

    imageFiles.sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
    );

    const item = {
      name,
      type: imageFiles.length ? "image" : "folder",
      images: imageFiles,
    };

    if (item.type === "image") {
      images.push(item);
    } else {
      folders.push(item);
    }
  }

  const sort = (a, b) =>
    a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: "base",
    });

  return [...folders.sort(sort), ...images.sort(sort)];
}

async function scanFolders(folder) {
  const folders = [];

  for await (const [name, entry] of folder.entries()) {
    if (entry.kind === "directory") {
      folders.push(name);
    }
  }

  return folders;
}

function toFileUrl(path) {
  const normalized = path.replace(/\\/g, "/");

  return (
    "file:///" +
    normalized
      .split("/")
      .map((part, index) => (index === 0 ? part : encodeURIComponent(part)))
      .join("/")
  );
}

function toWindowsPath(root, ...parts) {
  const base = root.replace(/\//g, "\\").replace(/\\+$/, "");

  return [
    base,
    ...parts.map((part) => part.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")),
  ].join("\\");
}

async function regenerateIndex(folder, folderPath, excludeName = null) {
  const output = await getOutputFolderHandle();

  let directory = output;

  for (const part of folderPath) {
    directory = await directory.getDirectoryHandle(part);
  }

  const htmlName =
    folderPath.length === 0 ? `${output.name}.html` : "index.html";

  const file = await directory.getFileHandle(htmlName);
  const content = await (await file.getFile()).text();

  const doc = new DOMParser().parseFromString(content, "text/html");
  const images = [...doc.querySelectorAll("img[src]")];
  const list = doc.querySelector("#list");

  if (!list) {
    throw new Error(`找不到 ${htmlName} 的漫畫列表`);
  }

  const items = (await scanDirectory(folder)).filter(
    (item) => item.name !== excludeName,
  );
  const cards = [];
  const searchItems = [];

  for (const item of items) {
    const path = [...folderPath, item.name].join("/");
    const link =
      item.type === "folder"
        ? `${encodeURIComponent(item.name)}/index.html`
        : `${encodeURIComponent(item.name)}.html`;

    const thumb =
      item.type === "image"
        ? toFileUrl(
            [viewerPath, ...folderPath, item.name, item.images[0]].join("/"),
          )
        : "";

    const card = renderItem(item, path, link, thumb);

    cards.push(card);

    searchItems.push({
      name: item.name,
      type: item.type,
      link,
      thumb,
      path,
    });
  }

  list.replaceChildren(...cards.map((card) => doc.importNode(card, true)));

  const scripts = [...doc.querySelectorAll("script")];

  const searchScript = scripts.find((script) =>
    script.textContent.includes("const all = "),
  );

  if (!searchScript) {
    throw new Error(`${htmlName} 找不到搜尋資料`);
  }

  searchScript.textContent = searchScript.textContent.replace(
    /const all = \[[\s\S]*?\];/,
    () => `const all = ${JSON.stringify(searchItems)};`,
  );

  return {
    doc,
    htmlName,
    folderPath,
    searchItems,
  };
}

async function writeIndexHtml(result) {
  const output = await getOutputFolderHandle();

  let directory = output;

  for (const part of result.folderPath) {
    directory = await directory.getDirectoryHandle(part);
  }

  const file = await directory.getFileHandle(result.htmlName);

  const writable = await file.createWritable();

  try {
    await writable.write(
      "<!DOCTYPE html>\n" + result.doc.documentElement.outerHTML,
    );

    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

async function syncMovedComicSearch(oldPath, newPath) {
  const totalStart = performance.now();
  const timings = {
    getOutput: 0,
    prepareData: 0,
    updateCurrentSearch: 0,
    buildDirectories: 0,
    getDirectory: 0,
    readFile: 0,
    parseHtml: 0,
    extractSearchData: 0,
    updateSearchData: 0,
    serializeHtml: 0,
    writeFile: 0,
  };

  let stageStart = performance.now();

  const output = await getOutputFolderHandle();
  timings.getOutput = performance.now() - stageStart;

  stageStart = performance.now();

  const outputUrl = new URL(location.href);
  const segments = outputUrl.pathname.split("/");
  const rootIndex = segments.findIndex(
    (segment) => decodeURIComponent(segment) === output.name,
  );

  if (rootIndex === -1) {
    throw new Error("無法定位 HTML 輸出根目錄");
  }

  outputUrl.pathname = segments.slice(0, rootIndex + 1).join("/") + "/";

  const newLink = new URL(
    newPath.split("/").map(encodeURIComponent).join("/") + ".html",
    outputUrl,
  ).href;

  const oldPrefix = toFileUrl(`${viewerPath}/${oldPath}/`);
  const newPrefix = toFileUrl(`${viewerPath}/${newPath}/`);

  const updateItems = (items) =>
    items.map((item) => {
      if (item.path !== oldPath) return item;

      const oldThumb = new URL(item.thumb, location.href).href;

      return {
        ...item,
        path: newPath,
        link: newLink,
        thumb: oldThumb.startsWith(oldPrefix)
          ? newPrefix + oldThumb.slice(oldPrefix.length)
          : oldThumb,
      };
    });

  const originalItem = all.find((item) => item.path === oldPath);

  if (!originalItem) {
    throw new Error(`找不到搬移漫畫的搜尋資料：${oldPath}`);
  }

  const movedItem = updateItems([originalItem])[0];
  timings.prepareData = performance.now() - stageStart;

  // 同步目前頁面的搜尋資料
  stageStart = performance.now();

  const updated = updateItems(all);
  all.splice(0, all.length, ...updated);

  timings.updateCurrentSearch = performance.now() - stageStart;

  // 同步各層目錄 HTML 中的搜尋資料
  stageStart = performance.now();

  const directories = new Set([""]);

  for (const path of [oldPath, newPath]) {
    const parts = path.split("/").slice(0, -1);

    for (let i = 1; i <= parts.length; i++) {
      directories.add(parts.slice(0, i).join("/"));
    }
  }

  timings.buildDirectories = performance.now() - stageStart;

  const directoryTimings = [];
  const writeJobs = [];

  for (const path of directories) {
    const directoryTiming = {
      path: path || "(root)",
      getDirectory: 0,
      readFile: 0,
      parseHtml: 0,
      extractSearchData: 0,
      updateSearchData: 0,
      serializeHtml: 0,
      writeFile: 0,
    };

    stageStart = performance.now();

    let directory = output;

    for (const part of path.split("/").filter(Boolean)) {
      directory = await directory.getDirectoryHandle(part);
    }

    directoryTiming.getDirectory = performance.now() - stageStart;
    timings.getDirectory += directoryTiming.getDirectory;

    const htmlName = path ? "index.html" : `${output.name}.html`;

    stageStart = performance.now();

    const file = await directory.getFileHandle(htmlName);
    const content = await (await file.getFile()).text();

    directoryTiming.readFile = performance.now() - stageStart;
    timings.readFile += directoryTiming.readFile;

    stageStart = performance.now();

    const doc = new DOMParser().parseFromString(content, "text/html");

    directoryTiming.parseHtml = performance.now() - stageStart;
    timings.parseHtml += directoryTiming.parseHtml;

    stageStart = performance.now();

    const script = [...doc.querySelectorAll("script")].find((element) =>
      element.textContent.includes("const all = "),
    );

    if (!script) {
      throw new Error(`${htmlName} 找不到搜尋資料`);
    }

    const match = script.textContent.match(/const all = (\[[\s\S]*?\]);/);

    if (!match) {
      throw new Error(`${htmlName} 搜尋資料格式錯誤`);
    }

    const items = JSON.parse(match[1]);

    directoryTiming.extractSearchData = performance.now() - stageStart;
    timings.extractSearchData += directoryTiming.extractSearchData;

    stageStart = performance.now();

    // 移除舊路徑與重複的新路徑紀錄
    const updatedItems = updateItems(items).filter(
      (item) => item.path !== newPath,
    );

    // 將搬移後的漫畫加入搜尋索引
    updatedItems.push(movedItem);

    script.textContent = script.textContent.replace(
      /const all = \[[\s\S]*?\];/,
      () => `const all = ${JSON.stringify(updatedItems)};`,
    );

    directoryTiming.updateSearchData = performance.now() - stageStart;
    timings.updateSearchData += directoryTiming.updateSearchData;

    stageStart = performance.now();

    const html = "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;

    directoryTiming.serializeHtml = performance.now() - stageStart;
    timings.serializeHtml += directoryTiming.serializeHtml;

    writeJobs.push({
      file,
      html,
      directoryTiming,
    });

    directoryTimings.push(directoryTiming);
  }
  // 同時寫入所有更新後的 HTML
  await Promise.all(
    writeJobs.map(async ({ file, html, directoryTiming }) => {
      let writeStart = performance.now();

      const writable = await file.createWritable();
      const createWritableTime = performance.now() - writeStart;

      try {
        writeStart = performance.now();
        await writable.write(html);
        const writeTime = performance.now() - writeStart;

        writeStart = performance.now();
        await writable.close();
        const closeTime = performance.now() - writeStart;

        directoryTiming.writeFile = createWritableTime + writeTime + closeTime;

        timings.writeFile += directoryTiming.writeFile;

        console.log(`搜尋索引寫入 ${directoryTiming.path}：`, {
          createWritable: createWritableTime.toFixed(2),
          write: writeTime.toFixed(2),
          close: closeTime.toFixed(2),
        });
      } catch (error) {
        await writable.abort().catch(() => {});
        throw error;
      }
    }),
  );
  // 舊卡片樣板已不適用，交由搜尋函式重新建立
  cardTemplates.delete(oldPath);

  console.log("搜尋索引各目錄耗時 (ms)：", directoryTimings);
  console.log("搜尋索引階段耗時 (ms)：", timings);
  console.log(
    "搜尋索引函式總耗時 (ms)：",
    (performance.now() - totalStart).toFixed(2),
  );
}

async function regenerateChapter(oldPath, newPath) {
  const output = await getOutputFolderHandle();
  const parts = oldPath.split("/");
  const name = parts.at(-1);
  const htmlName = `${name}.html`;

  let directory = output;

  for (const part of parts.slice(0, -1)) {
    directory = await directory.getDirectoryHandle(part);
  }

  const file = await directory.getFileHandle(htmlName);
  const content = await (await file.getFile()).text();
  const doc = new DOMParser().parseFromString(content, "text/html");
  const images = [...doc.querySelectorAll("img[src]")];

  // 更新漫畫來源路徑
  const sourcePath = doc.querySelector("#comic-source-path");

  if (sourcePath) {
    sourcePath.textContent = newPath.split("/").slice(0, -1).join("/");
  }

  const oldPrefix = toFileUrl(`${viewerPath}/${oldPath}/`);
  const newPrefix = toFileUrl(`${viewerPath}/${newPath}/`);

  // 定位實際的 HTML 輸出根目錄
  const url = new URL(location.href);
  const segments = url.pathname.split("/");

  const outputIndex = segments.findIndex(
    (segment, index) =>
      decodeURIComponent(segment) === "_comic_viewer_output" &&
      decodeURIComponent(segments[index + 1] || "") === output.name,
  );

  if (outputIndex === -1) {
    throw new Error("無法定位 HTML 輸出根目錄");
  }

  const outputRootUrl = new URL(url.href);
  outputRootUrl.pathname = segments.slice(0, outputIndex + 2).join("/") + "/";

  // 以原始閱讀 HTML 的位置作為相對路徑基準
  const baseUrl = new URL(
    [...parts.slice(0, -1), htmlName].map(encodeURIComponent).join("/"),
    outputRootUrl,
  );

  let updated = 0;

  for (const img of images) {
    const src = img.getAttribute("src");
    const absoluteUrl = new URL(src, baseUrl).href;

    const oldPathDecoded = decodeURI(oldPrefix);
    const absoluteDecoded = decodeURI(absoluteUrl).replace(
      /^file:\/\/\/([a-z])%3A\//i,
      "file:///$1:/",
    );

    if (!absoluteDecoded.startsWith(oldPathDecoded)) continue;

    const relativePath = absoluteDecoded.slice(oldPathDecoded.length);

    img.setAttribute("src", newPrefix + relativePath);
    updated++;
  }

  for (const element of doc.querySelectorAll("link[href], script[src]")) {
    const attribute = element.hasAttribute("href") ? "href" : "src";
    const value = element.getAttribute(attribute);

    if (!value) continue;

    element.setAttribute(attribute, new URL(value, baseUrl).href);
  }

  const destinationParent = newPath.split("/").slice(0, -1);

  const indexName =
    destinationParent.length === 0 ? `${output.name}.html` : "index.html";

  const parentIndexUrl = encodeURIComponent(indexName);

  for (const script of doc.querySelectorAll("script:not([src])")) {
    if (!script.textContent.includes("const parentIndex =")) continue;

    script.textContent = script.textContent.replace(
      /const parentIndex = "[^"]*";/,
      `const parentIndex = ${JSON.stringify(parentIndexUrl)};`,
    );

    break;
  }

  const backLink = doc.querySelector("#back a[href]");

  if (backLink) {
    backLink.setAttribute("href", parentIndexUrl);
  }

  return { doc, htmlName, newPath, updated };
}

async function writeChapterHtml(result) {
  const output = await getOutputFolderHandle();

  let directory = output;

  for (const part of result.newPath.split("/").slice(0, -1)) {
    directory = await directory.getDirectoryHandle(part, {
      create: true,
    });
  }

  const file = await directory.getFileHandle(result.htmlName, {
    create: true,
  });

  const writable = await file.createWritable();

  try {
    await writable.write(
      "<!DOCTYPE html>\n" + result.doc.documentElement.outerHTML,
    );

    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

function renderItem(item, path, link, thumb) {
  const template = cardTemplates.values().next().value;

  if (!template) {
    throw new Error("找不到漫畫卡片樣板");
  }

  const card = template.cloneNode(true);

  card.dataset.itemPath = JSON.stringify(path);

  const anchor = card.querySelector("a");
  anchor.href = link;

  const title = anchor.querySelector("div:last-child");
  title.textContent = item.name;

  const cover = anchor.querySelector("img, .folder-thumb");

  if (item.type === "image") {
    const img = document.createElement("img");

    img.className = "w-full aspect-[3/4] object-cover";
    img.src = thumb;

    cover.replaceWith(img);
  } else {
    const folder = document.createElement("div");

    folder.className = "folder-thumb";
    folder.textContent = "📁";

    cover.replaceWith(folder);
  }

  return card;
}

async function relocateComicHtml(source, oldPath, newPath) {
  let stage = "取得 HTML 輸出資料夾";

  try {
    const output = await getOutputFolderHandle();

    stage = "掃描搬移後的子資料夾";
    const folders = await scanFolders(source);

    let containsImages = false;

    for await (const [name, entry] of source.entries()) {
      if (entry.kind === "file" && /\.(jpg|jpeg|png|webp)$/i.test(name)) {
        containsImages = true;
        break;
      }
    }

    if (containsImages) {
      stage = "重新產生漫畫閱讀 HTML";
      const chapter = await regenerateChapter(oldPath, newPath);

      if (chapter.updated === 0) {
        throw new Error(`閱讀頁未更新圖片：${oldPath}`);
      }

      stage = "寫入漫畫閱讀 HTML";
      await writeChapterHtml(chapter);
      return;
    }

    stage = "取得原本的漫畫索引目錄";
    let oldDir = output;

    for (const part of oldPath.split("/")) {
      oldDir = await oldDir.getDirectoryHandle(part);
    }

    stage = "讀取原本的 index.html";
    const oldFile = await oldDir.getFileHandle("index.html");
    const content = await (await oldFile.getFile()).text();
    const doc = new DOMParser().parseFromString(content, "text/html");

    stage = "更新搬移後的索引 HTML";

    const url = new URL(location.href);
    const segments = url.pathname.split("/");

    const outputIndex = segments.findIndex(
      (segment) => decodeURIComponent(segment) === output.name,
    );

    if (outputIndex === -1) {
      throw new Error("無法定位 HTML 輸出根目錄");
    }

    const outputRootUrl = new URL(url.href);

    outputRootUrl.pathname = segments.slice(0, outputIndex + 1).join("/") + "/";

    const oldBase = new URL(
      [...oldPath.split("/"), "index.html"].map(encodeURIComponent).join("/"),
      outputRootUrl,
    );

    for (const element of doc.querySelectorAll("link[href], script[src]")) {
      const attribute = element.hasAttribute("href") ? "href" : "src";
      const value = element.getAttribute(attribute);

      if (value) {
        element.setAttribute(attribute, new URL(value, oldBase).href);
      }
    }

    const parent = newPath.split("/").slice(0, -1);

    const parentIndex =
      parent.length === 0
        ? `../${encodeURIComponent(output.name)}.html`
        : "../index.html";

    const back = doc.querySelector("#back a[href]");

    if (back) {
      back.setAttribute("href", parentIndex);
    }

    let newDir = output;

    for (const part of newPath.split("/")) {
      newDir = await newDir.getDirectoryHandle(part, { create: true });
    }

    const newFile = await newDir.getFileHandle("index.html", {
      create: true,
    });

    const writable = await newFile.createWritable();

    try {
      await writable.write("<!DOCTYPE html>\n" + doc.documentElement.outerHTML);
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }

    for (const name of folders) {
      const child = await source.getDirectoryHandle(name);

      await relocateComicHtml(
        child,
        `${oldPath}/${name}`,
        `${newPath}/${name}`,
      );
    }

    const indexResult = await regenerateIndex(source, newPath.split("/"));

    await writeIndexHtml(indexResult);
  } catch (error) {
    console.error("relocateComicHtml 失敗階段：", stage);
    console.error("oldPath：", oldPath);
    console.error("newPath：", newPath);
    console.error("錯誤：", error);

    throw error;
  }
}

function showMoveStatus(message) {
  let status = document.getElementById("move-status");

  if (!status) {
    status = document.createElement("div");
    status.id = "move-status";

    Object.assign(status.style, {
      position: "fixed",
      top: "24px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "9999",
      padding: "12px 20px",
      background: "#333",
      color: "#fff",
      borderRadius: "8px",
      boxShadow: "0 4px 12px #0003",
    });

    document.body.appendChild(status);
  }

  status.textContent = message;
  status.hidden = false;
}

function hideMoveStatus() {
  document.getElementById("move-status")?.remove();
}

async function moveComic(card) {
  const moveTimer = "搬移總時間";
  console.time(moveTimer);

  try {
    const root = await ensureFolderPermissions();

    const path = JSON.parse(card.dataset.itemPath);
    const parts = path.split("/");

    if (parts.some((part) => !part || part === "." || part === "..")) {
      throw new Error("無效的漫畫資料夾路徑");
    }

    const destination = await window.showDirectoryPicker({
      id: "comic-move-destination",
      mode: "readwrite",
      startIn: root,
    });

    const destinationPath = await root.resolve(destination);

    if (destinationPath === null) {
      alert("目的地不在目前漫畫庫內，已取消移動。");
      return;
    }

    const sourcePath = parts.slice(0, -1);

    const isInsideSource =
      destinationPath.length >= parts.length &&
      parts.every((part, index) => destinationPath[index] === part);

    if (isInsideSource) {
      alert("不能將漫畫移動到自己的資料夾或子資料夾。");
      return;
    }

    if (
      destinationPath.length === sourcePath.length &&
      destinationPath.every((part, index) => part === sourcePath[index])
    ) {
      alert("來源與目的地相同，不需要移動。");
      return;
    }

    const name = parts.at(-1);

    let sourceParent = root;

    for (const part of sourcePath) {
      sourceParent = await sourceParent.getDirectoryHandle(part);
    }

    await sourceParent.getDirectoryHandle(name);

    // 不覆蓋既有資料夾或檔案
    for await (const [entryName] of destination.entries()) {
      if (entryName === name) {
        throw new Error(`目的地已存在「${name}」，已取消移動`);
      }
    }

    const targetPath = [...destinationPath, name].join("/");

    if (
      !confirm(
        `確定移動「${name}」嗎？\n\n` +
          `來源：${path}\n` +
          `目的地：${targetPath}`,
      )
    ) {
      return;
    }

    showMoveStatus("搬移中…");

    const sourceAbsolutePath = toWindowsPath(viewerPath, path);
    const destinationAbsolutePath = toWindowsPath(
      viewerPath,
      ...destinationPath,
    );

    const params = new URLSearchParams({
      source: sourceAbsolutePath,
      destination: destinationAbsolutePath,
      root: viewerPath,
    });

    console.time("2. 外部程式啟動與等待");

    const waitPromise = waitForComicMove(sourceParent, destination, name);

    window.location.href = `comicviewer://move-folder?${params.toString()}`;

    try {
      await waitPromise;
    } catch (error) {
      throw new Error(`漫畫資料夾移動失敗：${error.message}`);
    }

    console.timeEnd("2. 外部程式啟動與等待");

    console.time("1. 更新 HTML 與索引");

    let stage = "取得搬移後的漫畫資料夾";

    try {
      // 原生移動完成後，重新取得目的地資料夾 Handle
      const target = await destination.getDirectoryHandle(name);

      console.time("3. 更新漫畫 HTML");
      await relocateComicHtml(target, path, targetPath);
      console.timeEnd("3. 更新漫畫 HTML");

      console.time("4. 更新目的地索引");
      const destinationIndex = await regenerateIndex(
        destination,
        destinationPath,
      );
      await writeIndexHtml(destinationIndex);
      console.timeEnd("4. 更新目的地索引");

      console.time("5. 更新來源索引");
      const sourceIndex = await regenerateIndex(sourceParent, sourcePath);
      await writeIndexHtml(sourceIndex);
      console.timeEnd("5. 更新來源索引");

      console.time("6. 同步搜尋索引");
      await syncMovedComicSearch(path, targetPath);
      console.timeEnd("6. 同步搜尋索引");
    } catch (error) {
      throw new Error(`資料夾已搬移，但索引更新失敗：${error.message}`);
    }

    console.timeEnd("1. 更新 HTML 與索引");

    card.remove();

    // 搜尋頁搬移成功後，重新顯示搜尋結果
    if (searchInput.value.trim()) {
      search();
    }

    showMoveStatus(`搬移成功：${name}`);
    setTimeout(hideMoveStatus, 3000);
  } finally {
    console.timeEnd(moveTimer);
  }
}

async function deleteComic(card) {
  const root = await ensureFolderPermissions();

  const path = JSON.parse(card.dataset.itemPath);
  const parts = path.split("/");

  if (
    parts.length === 0 ||
    parts.some((part) => !part || part === "." || part === "..")
  ) {
    throw new Error("無效的漫畫資料夾路徑");
  }

  const name = parts[parts.length - 1];

  if (!confirm(`確定永久刪除「${name}」嗎？\n\n此操作無法復原。`)) {
    return;
  }

  let parent = root;

  for (const part of parts.slice(0, -1)) {
    parent = await parent.getDirectoryHandle(part);
  }

  // 刪除前確認目標確實是資料夾
  await parent.getDirectoryHandle(name);

  await parent.removeEntry(name, { recursive: true });

  const sourceIndex = await regenerateIndex(parent, parts.slice(0, -1));
  await writeIndexHtml(sourceIndex);

  card.remove();
  cardTemplates.delete(path);

  // 同步移除搜尋資料，避免搜尋到已刪除的漫畫
  const index = all.findIndex((item) => item.path === path);

  if (index !== -1) {
    all.splice(index, 1);
  }

  alert(`已刪除：${name}`);
}

// 點擊其他區域時，關閉已開啟的卡片選單
document.addEventListener("click", (event) => {
  const clickedMenu = event.target.closest("#list details");

  document.querySelectorAll("#list details").forEach((menu) => {
    if (menu !== clickedMenu) {
      menu.open = false;
    }

    const card = menu.closest("#list > li");
    if (card) {
      card.style.zIndex = menu.open ? "100" : "";
    }
  });

  if (clickedMenu) {
    requestAnimationFrame(() => {
      const card = clickedMenu.closest("#list > li");
      if (card) {
        card.style.zIndex = clickedMenu.open ? "100" : "";
      }
    });
  }
});

document.getElementById("list").addEventListener("click", async (event) => {
  const button = event.target.closest(
    '[data-action="delete"], [data-action="move"]',
  );

  if (!button) return;

  event.preventDefault();
  event.stopPropagation();

  const card = button.closest("[data-item-path]");
  if (!card) return;

  button.disabled = true;

  try {
    if (button.dataset.action === "move") {
      await moveComic(card);
    } else {
      await deleteComic(card);
    }
  } catch (error) {
    if (button.dataset.action === "move") {
      if (error.name !== "AbortError") {
        const message = error.message.startsWith("資料夾已搬移")
          ? error.message
          : `搬移失敗：${error.message}`;

        showMoveStatus(message);
        setTimeout(hideMoveStatus, 5000);
      }
    } else if (error.name !== "AbortError") {
      alert(`刪除失敗：${error.message}`);
    }
  } finally {
    button.disabled = false;
  }
});
