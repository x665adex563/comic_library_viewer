## Windows Build

```powershell
pyinstaller --noconfirm --clean --distpath .. .\ComicLibraryViewer.spec
```

- 使用 `ComicLibraryViewer.spec` 打包。
- `console=False`：不顯示命令提示字元視窗。
- 輸出：`ComicLibraryViewer/` 資料夾。
