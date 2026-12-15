import json
import os
import shutil
import sys
from urllib.parse import parse_qs, urlparse
from core.paths import OUTPUT_ROOT
from core.scanner import (
    relocate_snapshot_paths,
    update_directory_snapshot_times,
)
from viewer import (
    regenerate_moved_item_html,
    regenerate_directory_index,
    update_moved_search_index,
)


def is_inside_root(path, root):
    try:
        return os.path.commonpath([root, path]) == root
    except ValueError:
        return False


def move_folder(source, destination, root):
    root = os.path.normcase(os.path.abspath(root))
    source = os.path.normcase(os.path.abspath(source))
    destination = os.path.normcase(os.path.abspath(destination))

    if not os.path.isdir(root):
        raise ValueError("漫畫庫根目錄不存在")

    if not os.path.isdir(source):
        raise ValueError("來源資料夾不存在")

    if not os.path.isdir(destination):
        raise ValueError("目的地資料夾不存在")

    if source == root or not is_inside_root(source, root):
        raise ValueError("來源資料夾不在漫畫庫內")

    if not is_inside_root(destination, root):
        raise ValueError("目的地不在漫畫庫內")

    if destination == source or is_inside_root(destination, source):
        raise ValueError("不能將資料夾移動到自身或其子資料夾")

    target = os.path.join(destination, os.path.basename(source))

    if os.path.exists(target):
        raise FileExistsError("目的地已經存在同名資料夾")

    shutil.move(source, target)
    return target


def update_move_snapshots(source, destination, target, root, viewer_folder):
    source_relative = os.path.relpath(source, root)
    target_relative = os.path.relpath(target, root)

    source_parent_relative = os.path.relpath(os.path.dirname(source), root)
    destination_relative = os.path.relpath(destination, root)

    snapshot_path = os.path.join(viewer_folder, ".snapshot.json")
    directory_snapshot_path = os.path.join(viewer_folder, ".directory_snapshot.json")

    with open(snapshot_path, "r", encoding="utf-8") as f:
        snapshot = json.load(f)

    with open(directory_snapshot_path, "r", encoding="utf-8") as f:
        directory_snapshot = json.load(f)

    snapshot = relocate_snapshot_paths(
        snapshot,
        source_relative,
        target_relative,
    )

    directory_snapshot = relocate_snapshot_paths(
        directory_snapshot,
        source_relative,
        target_relative,
    )

    directory_snapshot = update_directory_snapshot_times(
        directory_snapshot,
        root,
        source_parent_relative,
        destination_relative,
    )

    for path, data in (
        (snapshot_path, snapshot),
        (directory_snapshot_path, directory_snapshot),
    ):
        temp_path = path + ".tmp"

        with open(temp_path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)

        os.replace(temp_path, path)


def remove_old_item_html(source, root, viewer_folder):
    relative_path = os.path.relpath(source, root)

    # 資料夾類型：刪除整個舊 HTML 輸出目錄
    old_output_dir = os.path.join(viewer_folder, relative_path)

    if os.path.isdir(old_output_dir):
        shutil.rmtree(old_output_dir)
        return

    # 漫畫章節類型：刪除舊的章節 HTML
    parent_relative = os.path.dirname(relative_path)
    name = os.path.basename(relative_path)

    old_html_path = os.path.join(
        viewer_folder,
        parent_relative,
        name + ".html",
    )

    if os.path.isfile(old_html_path):
        os.remove(old_html_path)


def write_move_status(request_id, status, error=None):
    status_path = os.path.join(
        OUTPUT_ROOT,
        "_comic_move_status.json",
    )
    temp_path = status_path + ".tmp"

    data = {
        "request_id": request_id,
        "status": status,
    }

    if error:
        data["error"] = str(error)

    with open(temp_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)

    os.replace(temp_path, status_path)


def move_comic_and_rebuild(source, destination, root):
    target = move_folder(source, destination, root)

    comic_name = os.path.basename(os.path.normpath(root))
    viewer_folder = os.path.join(OUTPUT_ROOT, comic_name)

    # 更新搬移項目及其子樹 HTML
    regenerate_moved_item_html(
        target,
        viewer_folder,
        root,
    )

    # 清除舊位置的 HTML 輸出
    remove_old_item_html(
        source,
        root,
        viewer_folder,
    )

    # 更新來源與目的地目錄
    regenerate_directory_index(
        os.path.dirname(source),
        viewer_folder,
        root,
    )

    regenerate_directory_index(
        destination,
        viewer_folder,
        root,
    )

    # 更新共用搜尋索引
    update_moved_search_index(
        source,
        target,
        viewer_folder,
        root,
    )

    # 更新 Snapshot
    update_move_snapshots(
        source,
        destination,
        target,
        root,
        viewer_folder,
    )

    return target


def handle_command(uri):
    parsed = urlparse(uri)
    if parsed.scheme != "comicviewer":
        return
    if parsed.netloc != "move-folder":
        return

    params = parse_qs(parsed.query)
    source = params.get("source", [""])[0]
    destination = params.get("destination", [""])[0]
    root = params.get("root", [""])[0]
    request_id = params.get("request_id", [""])[0]

    if not request_id:
        raise ValueError("缺少 request_id")

    try:
        if not source or not destination or not root:
            raise ValueError("缺少必要的路徑參數")

        move_comic_and_rebuild(source, destination, root)
        write_move_status(request_id, "success")

    except Exception as error:
        write_move_status(request_id, "error", error)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        handle_command(sys.argv[1])
