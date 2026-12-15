import json
import os
import html
from pathlib import Path
from urllib.parse import quote
from core.paths import SCRIPT_DIR, html_safe_path
from core.templates import (
    FILE_MANAGEMENT_TEMPLATE_PATH,
    load_item_template,
    render_index_template,
    render_chapter_template,
)
from core.scanner import (
    IMAGE_EXTS,
    natural_sort_key,
    scan_directory,
)
from natsort import os_sorted


def render_item_html(item, library_root):
    template = load_item_template()

    with open(FILE_MANAGEMENT_TEMPLATE_PATH, "r", encoding="utf-8") as f:
        file_management_html = f.read()

    thumb_html = (
        f'<img class="w-full aspect-[3/4] object-cover" src="{item.thumb}">'
        if item.type == "image"
        else '<div class="folder-thumb">📁</div>'
    )

    return (
        template.replace("{{LINK}}", item.link)
        .replace("{{THUMB}}", thumb_html)
        .replace("{{NAME}}", item.name)
        .replace(
            "{{ITEM_PATH}}",
            html.escape(
                json.dumps(
                    os.path.relpath(item.path, library_root).replace("\\", "/"),
                    ensure_ascii=False,
                ),
                quote=True,
            ),
        )
        .replace("{{FILE_MANAGEMENT}}", file_management_html)
    )


# --------------------
# 單話漫畫頁
# --------------------
def generate_chapter_html(
    folder,
    viewer_folder,
    parent_index_html,
    previous_item,
    next_item,
    library_root,
    is_series,
):
    images = os_sorted(
        [f for f in os.listdir(folder) if f.lower().endswith(IMAGE_EXTS)]
    )

    folder_name = os.path.basename(folder)
    relative_parent = os.path.relpath(os.path.dirname(folder), library_root)
    source_path = os.path.basename(os.path.normpath(library_root))

    if relative_parent != ".":
        source_path += "/" + relative_parent.replace("\\", "/")

    output_dir = os.path.join(viewer_folder, relative_parent)
    os.makedirs(output_dir, exist_ok=True)

    html_file = os.path.join(output_dir, f"{folder_name}.html")

    comic_title = (
        os.path.splitext(os.path.basename(parent_index_html))[0]
        if is_series
        else folder_name
    )

    previous_link = ""
    next_link = ""

    if previous_item:
        previous_link = html_safe_path(
            os.path.join(output_dir, f"{previous_item.name}.html"), html_file
        )

    if next_item:
        next_link = html_safe_path(
            os.path.join(output_dir, f"{next_item.name}.html"), html_file
        )

    back_button_html = ""
    parent_link = ""

    if parent_index_html:
        parent_link = html_safe_path(parent_index_html, html_file)

        back_button_html = (
            '<div id="back" class="ui-fade fixed top-5 left-5 z-[1000]">'
            f'<a class="absolute top-[10px] left-[10px] p-[50px] bg-black text-white '
            f"no-underline rounded-lg text-[20px] opacity-40 "
            f"hover:opacity-100 hover:bg-[#222222] transition-[opacity,background] "
            f'duration-[250ms] ease-in-out" '
            f'href="{parent_link}">←</a>'
            "</div>"
        )

    images_html = ""

    for img in images:
        images_html += (
            f'<img class="block max-w-[var(--single-page-max-width)] h-auto mx-auto" '
            f'loading="lazy" '
            f'src="{html_safe_path(os.path.join(folder, img), html_file)}">\n'
        )

    tailwind_css_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "tailwind-output.css"),
        html_file,
    )

    chapter_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "chapter.js"),
        html_file,
    )

    preload_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "preload.js"),
        html_file,
    )

    chapter_app_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "chapter-app.js"),
        html_file,
    )

    remote_mode_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "remote-mode.js"),
        html_file,
    )

    single_page_mode_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "single-page-mode.js"),
        html_file,
    )

    single_page_settings_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "single-page-settings.js"),
        html_file,
    )

    reading_history_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "reading-history.js"),
        html_file,
    )

    page_navigation_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "page-navigation.js"),
        html_file,
    )

    page_turning_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "page-turning.js"),
        html_file,
    )

    ui_visibility_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "ui-visibility.js"),
        html_file,
    )

    chapter_events_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "chapter-events.js"),
        html_file,
    )

    remote_controls_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "remote-controls.js"),
        html_file,
    )

    reading_mode_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "reading-mode.js"),
        html_file,
    )

    template = render_chapter_template(
        folder_name,
        source_path,
        back_button_html,
        images_html,
        previous_link,
        next_link,
        parent_link,
        library_root,
        comic_title,
        is_series,
        tailwind_css_path,
        chapter_js_path,
        chapter_app_js_path,
        preload_js_path,
        remote_mode_js_path,
        single_page_mode_js_path,
        single_page_settings_js_path,
        reading_history_js_path,
        page_navigation_js_path,
        page_turning_js_path,
        ui_visibility_js_path,
        chapter_events_js_path,
        remote_controls_js_path,
        reading_mode_js_path,
    )

    if os.path.isfile(html_file):
        with open(html_file, "r", encoding="utf-8") as f:
            if f.read() == template:
                return html_file

    with open(html_file, "w", encoding="utf-8") as f:
        f.write(template)

    return html_file


def generate_single_index_html(
    folder,
    viewer_folder,
    index_name,
    parent_index_html,
    library_root,
):
    return generate_index_html(
        folder,
        viewer_folder,
        index_name,
        parent_index_html=parent_index_html,
        library_root=library_root,
        recursive=False,
        update_search_index=False,
    )


def regenerate_moved_directory_html(
    folder,
    viewer_folder,
    library_root,
    parent_index_html,
):
    relative_folder = os.path.relpath(folder, library_root)
    index_name = "index.html"

    generate_single_index_html(
        folder,
        viewer_folder,
        index_name,
        parent_index_html,
        library_root,
    )

    output_dir = os.path.join(viewer_folder, relative_folder)
    current_index_html = os.path.join(output_dir, index_name)

    for item in scan_directory(folder):
        if item.type == "folder":
            regenerate_moved_directory_html(
                item.path,
                viewer_folder,
                library_root,
                current_index_html,
            )


def regenerate_moved_item_html(folder, viewer_folder, library_root):
    parent_folder = os.path.dirname(folder)
    item_name = os.path.basename(folder)

    parent_relative = os.path.relpath(parent_folder, library_root)
    parent_output = os.path.join(viewer_folder, parent_relative)

    comic_name = os.path.basename(os.path.normpath(library_root))

    parent_index_name = comic_name + ".html" if parent_relative == "." else "index.html"

    parent_index_html = os.path.join(parent_output, parent_index_name)

    items = scan_directory(parent_folder)

    moved_item = next(
        (item for item in items if item.name == item_name),
        None,
    )

    if moved_item is None:
        raise FileNotFoundError(f"找不到搬移項目：{folder}")

    if moved_item.type == "folder":
        regenerate_moved_directory_html(
            folder,
            viewer_folder,
            library_root,
            parent_index_html,
        )
        return

    chapter_items = [
        item for item in items if item.type == "image" and item.name.isdigit()
    ]

    chapter_index = (
        chapter_items.index(moved_item) if moved_item in chapter_items else -1
    )

    previous_item = chapter_items[chapter_index - 1] if chapter_index > 0 else None

    next_item = (
        chapter_items[chapter_index + 1]
        if 0 <= chapter_index < len(chapter_items) - 1
        else None
    )

    generate_chapter_html(
        folder,
        viewer_folder,
        parent_index_html,
        previous_item,
        next_item,
        library_root,
        len(chapter_items) > 1,
    )


def regenerate_directory_index(folder, viewer_folder, library_root):
    relative_folder = os.path.relpath(folder, library_root)
    parent_folder = os.path.dirname(folder)

    comic_name = os.path.basename(os.path.normpath(library_root))
    index_name = comic_name + ".html" if relative_folder == "." else "index.html"

    if relative_folder == ".":
        parent_index_html = None
    else:
        parent_relative = os.path.relpath(parent_folder, library_root)
        parent_output = os.path.join(viewer_folder, parent_relative)

        parent_index_name = (
            comic_name + ".html" if parent_relative == "." else "index.html"
        )

        parent_index_html = os.path.join(parent_output, parent_index_name)

    return generate_single_index_html(
        folder,
        viewer_folder,
        index_name,
        parent_index_html,
        library_root,
    )


def update_moved_search_index(
    source_path,
    target_path,
    viewer_folder,
    library_root,
):
    search_index_file = os.path.join(viewer_folder, "search-index.js")

    with open(search_index_file, "r", encoding="utf-8") as f:
        content = f.read()

    prefix = "window.COMIC_SEARCH_INDEX = "
    search_index = json.loads(content.removeprefix(prefix).removesuffix(";"))

    source_relative = os.path.relpath(source_path, library_root).replace("\\", "/")

    search_index["items"] = [
        item
        for item in search_index["items"]
        if not (
            item["path"] == source_relative
            or item["path"].startswith(source_relative + "/")
        )
    ]

    def add_item(item):
        relative_path = os.path.relpath(item.path, library_root).replace("\\", "/")

        if item.type == "image":
            target_html = relative_path + ".html"

            thumb_path = os.path.join(item.path, item.images[0])

            thumb = quote(
                os.path.relpath(thumb_path, library_root).replace("\\", "/"),
                safe="/",
            )
        else:
            target_html = relative_path + "/index.html"
            thumb = ""

        search_index["items"].append(
            {
                "name": item.name,
                "type": item.type,
                "link": quote(target_html, safe="/"),
                "thumb": thumb,
                "path": relative_path,
            }
        )

        if item.type == "folder":
            for child in scan_directory(item.path):
                add_item(child)

    parent_items = scan_directory(os.path.dirname(target_path))

    moved_item = next(
        (
            item
            for item in parent_items
            if os.path.normcase(os.path.abspath(item.path))
            == os.path.normcase(os.path.abspath(target_path))
        ),
        None,
    )

    if moved_item is None:
        raise FileNotFoundError(f"搜尋索引找不到搬移項目：{target_path}")

    add_item(moved_item)

    search_index_js = prefix + json.dumps(search_index, ensure_ascii=False) + ";"

    with open(search_index_file, "w", encoding="utf-8") as f:
        f.write(search_index_js)


# --------------------
# 目錄頁
# --------------------
def generate_index_html(
    folder,
    viewer_folder,
    index_name,
    parent_index_html=None,
    all_items=None,
    library_root=None,
    changed_chapters=None,
    changed_directories=None,
    recursive=True,
    update_search_index=True,
):
    if all_items is None:
        all_items = []

    relative_folder = os.path.relpath(folder, library_root)
    output_dir = os.path.join(viewer_folder, relative_folder)
    os.makedirs(output_dir, exist_ok=True)

    html_file = os.path.join(
        output_dir, index_name if relative_folder == "." else "index.html"
    )
    folder_name = os.path.basename(folder)

    if parent_index_html:
        back_button_html = (
            '<div id="back" class="fixed top-5 left-5 z-[1000]">'
            f'<a class="absolute top-[10px] left-[10px] p-[50px] bg-black text-white '
            f"no-underline rounded-lg text-[20px] opacity-40 "
            f"hover:opacity-100 hover:bg-[#222222] transition-[opacity,background] "
            f'duration-[250ms] ease-in-out" '
            f'href="{html_safe_path(parent_index_html, html_file)}">←</a>'
            "</div>"
        )
    else:
        back_button_html = ""

    items = scan_directory(folder)

    items_html = ""

    chapter_items = [
        item for item in items if item.type == "image" and item.name.isdigit()
    ]

    chapter_structure_changed = changed_directories is not None and any(
        os.path.dirname(path) == os.path.normpath(folder)
        for path in changed_directories
    )

    for item in items:
        d_path = item.path

        previous_item = None
        next_item = None

        if item in chapter_items:
            chapter_index = chapter_items.index(item)

            if chapter_index > 0:
                previous_item = chapter_items[chapter_index - 1]

            if chapter_index < len(chapter_items) - 1:
                next_item = chapter_items[chapter_index + 1]

        if item.type == "image":
            is_series = len(chapter_items) > 1

            chapter_html = os.path.join(output_dir, f"{item.name}.html")

            if (
                changed_chapters is None
                or os.path.normpath(item.path) in changed_chapters
                or chapter_structure_changed
                or not os.path.isfile(chapter_html)
            ):
                generate_chapter_html(
                    d_path,
                    viewer_folder,
                    html_file,
                    previous_item,
                    next_item,
                    library_root,
                    is_series,
                )

            link = html_safe_path(chapter_html, html_file)
            thumb = html_safe_path(os.path.join(d_path, item.images[0]), html_file)

            item.link = link
            item.thumb = thumb

        else:
            sub_index = "index.html"

            if recursive:
                generate_index_html(
                    d_path,
                    viewer_folder,
                    sub_index,
                    html_file,
                    all_items,
                    library_root,
                    changed_chapters,
                    changed_directories,
                    recursive=True,
                    update_search_index=False,
                )

            item.link = html_safe_path(
                os.path.join(output_dir, item.name, sub_index), html_file
            )
            item.thumb = ""

        all_items.append(item)

        items_html += render_item_html(item, library_root)

    # 只有根目錄遞迴完成後，才建立完整的共用搜尋索引
    if parent_index_html is None and update_search_index:
        search_items = []

        for item in all_items:
            relative_path = os.path.relpath(item.path, library_root).replace("\\", "/")

            if item.type == "image":
                target_path = os.path.join(
                    viewer_folder,
                    os.path.relpath(item.path, library_root) + ".html",
                )

                thumb_path = os.path.join(item.path, item.images[0])

                thumb = quote(
                    os.path.relpath(thumb_path, library_root).replace("\\", "/"),
                    safe="/",
                )
            else:
                target_path = os.path.join(
                    viewer_folder,
                    os.path.relpath(item.path, library_root),
                    "index.html",
                )

                thumb = ""

            link = quote(
                os.path.relpath(target_path, viewer_folder).replace("\\", "/"),
                safe="/",
            )

            search_items.append(
                {
                    "name": item.name,
                    "type": item.type,
                    "link": link,
                    "thumb": thumb,
                    "path": relative_path,
                }
            )

        search_index = {
            "outputRoot": Path(viewer_folder).resolve().as_uri() + "/",
            "libraryRoot": Path(library_root).resolve().as_uri() + "/",
            "items": search_items,
        }

        search_index_js = (
            "window.COMIC_SEARCH_INDEX = "
            + json.dumps(search_index, ensure_ascii=False)
            + ";"
        )

        search_index_file = os.path.join(viewer_folder, "search-index.js")

        index_unchanged = False

        if os.path.isfile(search_index_file):
            with open(search_index_file, "r", encoding="utf-8") as f:
                index_unchanged = f.read() == search_index_js

        if not index_unchanged:
            with open(search_index_file, "w", encoding="utf-8") as f:
                f.write(search_index_js)

    tailwind_css_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "tailwind-output.css"),
        html_file,
    )

    file_management_js_path = html_safe_path(
        os.path.join(SCRIPT_DIR, "assets", "js", "file-management.js"),
        html_file,
    )

    search_index_js_path = html_safe_path(
        os.path.join(viewer_folder, "search-index.js"),
        html_file,
    )

    template = render_index_template(
        folder_name,
        items_html,
        back_button_html,
        search_index_js_path,
        index_name,
        library_root,
        tailwind_css_path,
        file_management_js_path,
    )

    if os.path.isfile(html_file):
        with open(html_file, "r", encoding="utf-8") as f:
            if f.read() == template:
                return html_file

    with open(html_file, "w", encoding="utf-8") as f:
        f.write(template)

    return html_file
