import json
import os
import shutil
import sys
import time
from urllib.parse import parse_qs, urlparse

STATUS_FILE = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "_comic_move_status.json",
)


def write_status(request_id, status, message="", elapsed_seconds=None):
    data = {
        "request_id": request_id,
        "status": status,
        "message": message,
        "elapsed_seconds": elapsed_seconds,
    }

    temp_file = STATUS_FILE + ".tmp"

    with open(temp_file, "w", encoding="utf-8") as file:
        json.dump(data, file, ensure_ascii=False)

    os.replace(temp_file, STATUS_FILE)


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


def handle_command(uri):
    parsed = urlparse(uri)

    if parsed.scheme != "comicviewer":
        return

    if parsed.netloc != "move-folder":
        return

    params = parse_qs(parsed.query)

    request_id = params.get("request_id", [""])[0]
    source = params.get("source", [""])[0]
    destination = params.get("destination", [""])[0]
    root = params.get("root", [""])[0]

    if not request_id:
        return

    try:
        if not source or not destination or not root:
            raise ValueError("缺少必要的路徑參數")

        move_started = time.perf_counter()

        move_folder(source, destination, root)

        move_seconds = time.perf_counter() - move_started

        write_status(
            request_id,
            "success",
            elapsed_seconds=move_seconds,
        )

    except Exception as error:
        write_status(request_id, "error", str(error))


if __name__ == "__main__":
    if len(sys.argv) > 1:
        handle_command(sys.argv[1])
