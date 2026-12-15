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

async function waitForComicMove(requestId) {
  const timeout = 10 * 60 * 1000;
  const startedAt = Date.now();

  const projectRoot = await getProjectRootHandle();
  const outputRoot = await projectRoot.getDirectoryHandle(
    "_comic_viewer_output",
  );

  while (Date.now() - startedAt < timeout) {
    try {
      const file = await outputRoot.getFileHandle("_comic_move_status.json");

      const content = await (await file.getFile()).text();
      const status = JSON.parse(content);

      if (status.request_id === requestId) {
        if (status.status === "success") {
          return status;
        }

        if (status.status === "error") {
          throw new Error(status.error || "Python 搬移或索引更新失敗");
        }
      }
    } catch (error) {
      if (error.name !== "NotFoundError") {
        throw error;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error("等待 Python 搬移作業逾時，請確認 EXE 是否成功執行");
}

async function refreshComicSearchData(oldPath) {
  const output = await getOutputFolderHandle();
  const file = await output.getFileHandle("search-index.js");
  const content = await (await file.getFile()).text();

  const prefix = "window.COMIC_SEARCH_INDEX = ";

  const searchIndex = JSON.parse(
    content.slice(prefix.length).trim().replace(/;$/, ""),
  );

  window.COMIC_SEARCH_INDEX.items = searchIndex.items;

  const updatedItems = searchIndex.items.map((item) => ({
    ...item,
    link: new URL(item.link, searchIndex.outputRoot).href,
    thumb: item.thumb ? new URL(item.thumb, searchIndex.libraryRoot).href : "",
  }));

  all.splice(0, all.length, ...updatedItems);

  for (const path of cardTemplates.keys()) {
    if (path === oldPath || path.startsWith(`${oldPath}/`)) {
      cardTemplates.delete(path);
    }
  }
}

async function scanDirectory(folder) {
  const folders = [];
  const images = [];
  const imageExts = /\.(jpg|jpeg|png|webp)$/i;

  for await (const [name, entry] of folder.entries()) {
    if (entry.kind !== "directory") continue;

    let firstImage = null;

    for await (const [fileName, child] of entry.entries()) {
      if (child.kind !== "file" || !imageExts.test(fileName)) {
        continue;
      }

      if (
        firstImage === null ||
        fileName.localeCompare(firstImage, undefined, {
          numeric: true,
          sensitivity: "base",
        }) < 0
      ) {
        firstImage = fileName;
      }
    }

    const item = {
      name,
      type: firstImage ? "image" : "folder",
      images: firstImage ? [firstImage] : [],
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
  }

  list.replaceChildren(...cards.map((card) => doc.importNode(card, true)));

  return {
    doc,
    htmlName,
    folderPath,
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

    const requestId = crypto.randomUUID();

    const params = new URLSearchParams({
      source: sourceAbsolutePath,
      destination: destinationAbsolutePath,
      root: viewerPath,
      request_id: requestId,
    });

    console.time("2. 外部程式啟動與等待");

    const waitPromise = waitForComicMove(requestId);

    window.location.href = `comicviewer://move-folder?${params.toString()}`;

    await waitPromise;

    await refreshComicSearchData(path);

    console.timeEnd("2. 外部程式啟動與等待");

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
