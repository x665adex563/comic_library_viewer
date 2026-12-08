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
  const name = viewerPath
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop();

  try {
    await handle.getFileHandle(".snapshot.json");
    await handle.getFileHandle(`${name}.html`);
  } catch {
    throw new Error(`請選擇正確的 HTML 輸出資料夾：${name}`);
  }
}

let outputFolderHandle = null;

async function getOutputFolderHandle() {
  if (outputFolderHandle) {
    const permission = await outputFolderHandle.queryPermission({
      mode: "readwrite",
    });

    if (permission === "granted") {
      await validateOutputFolder(outputFolderHandle);
      return outputFolderHandle;
    }
  }

  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("comic-viewer", 1);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  const savedHandle = await new Promise((resolve, reject) => {
    const tx = db.transaction("settings", "readonly");
    const request = tx.objectStore("settings").get(`output:${viewerPath}`);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  if (savedHandle) {
    let permission = await savedHandle.queryPermission({
      mode: "readwrite",
    });

    if (permission !== "granted") {
      permission = await savedHandle.requestPermission({
        mode: "readwrite",
      });
    }

    if (permission === "granted") {
      try {
        await validateOutputFolder(savedHandle);

        db.close();
        outputFolderHandle = savedHandle;
        return savedHandle;
      } catch {
        // 已儲存的資料夾無效，改由使用者重新選擇
      }
    }
  }

  const handle = await window.showDirectoryPicker({
    id: "comic-viewer-output",
    mode: "readwrite",
    ...(savedHandle ? { startIn: savedHandle } : {}),
  });

  await validateOutputFolder(handle);

  await new Promise((resolve, reject) => {
    const tx = db.transaction("settings", "readwrite");
    tx.objectStore("settings").put(handle, `output:${viewerPath}`);

    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });

  db.close();
  outputFolderHandle = handle;
  return handle;
}

async function ensureFolderPermissions() {
  const root = await getLibraryHandle();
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

async function getAuthorizedStatusHandle() {
  let handle = await getStatusHandle();

  let permission = handle
    ? await handle.queryPermission({ mode: "read" })
    : "prompt";

  if (permission !== "granted") {
    handle = await window.showDirectoryPicker({
      id: "comic-viewer",
      mode: "read",
      ...(handle ? { startIn: handle } : {}),
    });

    if (handle.name !== "comic_library_viewer") {
      throw new Error("請選擇 comic_library_viewer 專案根目錄");
    }

    await saveStatusHandle(handle);
  }

  return handle.getFileHandle("_comic_move_status.json");
}

async function readMoveStatus(handle) {
  const file = await handle.getFile();
  const content = await file.text();

  return JSON.parse(content);
}

async function waitForComicMove(requestId, handle) {
  while (true) {
    const status = await readMoveStatus(handle);

    if (status.request_id === requestId) {
      if (status.status === "success") {
        return;
      }

      if (status.status === "error") {
        throw new Error(status.message || "漫畫移動失敗");
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }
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
  const output = await getOutputFolderHandle();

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

  // 同步目前頁面的搜尋資料
  const updated = updateItems(all);
  all.splice(0, all.length, ...updated);

  // 同步各層目錄 HTML 中的搜尋資料
  const directories = new Set([""]);

  for (const path of [oldPath, newPath]) {
    const parts = path.split("/").slice(0, -1);

    for (let i = 1; i <= parts.length; i++) {
      directories.add(parts.slice(0, i).join("/"));
    }
  }

  for (const path of directories) {
    let directory = output;

    for (const part of path.split("/").filter(Boolean)) {
      directory = await directory.getDirectoryHandle(part);
    }

    const htmlName = path ? "index.html" : `${output.name}.html`;

    const file = await directory.getFileHandle(htmlName);
    const content = await (await file.getFile()).text();

    const doc = new DOMParser().parseFromString(content, "text/html");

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

    const writable = await file.createWritable();

    try {
      await writable.write("<!DOCTYPE html>\n" + doc.documentElement.outerHTML);
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }
  }

  // 舊卡片樣板已不適用，交由搜尋函式重新建立
  cardTemplates.delete(oldPath);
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

  const baseUrl = new URL(
    [...parts.slice(0, -1), htmlName].map(encodeURIComponent).join("/"),
    outputRootUrl,
  );

  let updated = 0;

  for (const img of images) {
    const src = img.getAttribute("src");
    const absoluteUrl = new URL(src, baseUrl).href;

    const oldPathDecoded = decodeURI(oldPrefix);
    const absoluteDecoded = decodeURI(absoluteUrl);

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
  const output = await getOutputFolderHandle();
  const items = await scanDirectory(source);

  let containsImages = false;

  for await (const [name, entry] of source.entries()) {
    if (entry.kind === "file" && /\.(jpg|jpeg|png|webp)$/i.test(name)) {
      containsImages = true;
      break;
    }
  }

  if (containsImages) {
    const chapter = await regenerateChapter(oldPath, newPath);

    if (chapter.updated === 0) {
      throw new Error(`閱讀頁未更新圖片：${oldPath}`);
    }

    await writeChapterHtml(chapter);
    return;
  }

  let oldDir = output;

  for (const part of oldPath.split("/")) {
    oldDir = await oldDir.getDirectoryHandle(part);
  }

  const oldFile = await oldDir.getFileHandle("index.html");
  const content = await (await oldFile.getFile()).text();
  const doc = new DOMParser().parseFromString(content, "text/html");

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

  for (const item of items) {
    const child = await source.getDirectoryHandle(item.name);

    await relocateComicHtml(
      child,
      `${oldPath}/${item.name}`,
      `${newPath}/${item.name}`,
    );
  }

  const indexResult = await regenerateIndex(source, newPath.split("/"));

  await writeIndexHtml(indexResult);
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
  console.time("搬移總時間");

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

  const statusHandle = await getAuthorizedStatusHandle();
  const requestId = crypto.randomUUID();

  const sourceAbsolutePath = toWindowsPath(viewerPath, path);
  const destinationAbsolutePath = toWindowsPath(viewerPath, ...destinationPath);

  const params = new URLSearchParams({
    source: sourceAbsolutePath,
    destination: destinationAbsolutePath,
    root: viewerPath,
    request_id: requestId,
  });

  const waitPromise = waitForComicMove(requestId, statusHandle);
  window.location.href = `comicviewer://move-folder?${params.toString()}`;

  try {
    await waitPromise;
  } catch (error) {
    throw new Error(`漫畫資料夾移動失敗：${error.message}`);
  }

  console.time("1. 更新 HTML 與索引");

  try {
    // 原生移動完成後，重新取得目的地資料夾 Handle
    const target = await destination.getDirectoryHandle(name);

    // 更新搬移後的漫畫 HTML
    await relocateComicHtml(target, path, targetPath);

    // 更新目的地索引
    const destinationIndex = await regenerateIndex(
      destination,
      destinationPath,
    );
    await writeIndexHtml(destinationIndex);

    // 更新來源索引（來源資料夾已經移走）
    const sourceIndex = await regenerateIndex(sourceParent, sourcePath);
    await writeIndexHtml(sourceIndex);

    // 同步所有相關目錄的搜尋索引
    await syncMovedComicSearch(path, targetPath);
  } catch (error) {
    throw new Error(`資料夾已搬移，但索引更新失敗：${error.message}`);
  }

  console.timeEnd("1. 更新 HTML 與索引");

  card.remove();

  // 搜尋頁搬移成功後，重新顯示搜尋結果
  if (searchInput.value.trim()) {
    search();
  }

  console.timeEnd("搬移總時間");

  showMoveStatus(`搬移成功：${name}`);
  setTimeout(hideMoveStatus, 3000);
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
