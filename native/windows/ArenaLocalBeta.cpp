#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <commctrl.h>
#include <shobjidl.h>
#include <shellapi.h>
#include <shlobj.h>

#include <algorithm>
#include <cwchar>
#include <cwctype>
#include <filesystem>
#include <initializer_list>
#include <fstream>
#include <iterator>
#include <string>
#include <system_error>
#include <vector>

#pragma comment(lib, "comctl32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "user32.lib")

namespace fs = std::filesystem;

namespace {
constexpr wchar_t kWindowClass[] = L"ArenaLocalCppBetaWindow";
constexpr int kSidebarWidth = 224;
constexpr DWORD kMaxPreviewBytes = 256 * 1024;
constexpr size_t kMaxWorkspaceEntries = 400;

enum ControlId : int {
  IdNavHome = 100,
  IdNavWorkspace,
  IdNavAppearance,
  IdReturnToElectron,
  IdChooseWorkspace,
  IdRefreshWorkspace,
  IdFileList,
  IdThemeSelect,
};

enum class Page { Home, Workspace, Appearance };

struct Palette {
  COLORREF background;
  COLORREF sidebar;
  COLORREF panel;
  COLORREF raised;
  COLORREF text;
  COLORREF muted;
  COLORREF accent;
  COLORREF accentText;
  COLORREF border;
};

struct FileItem {
  std::wstring name;
  bool directory = false;
};

struct AppState {
  HINSTANCE instance = nullptr;
  HWND window = nullptr;
  HFONT font = nullptr;
  HFONT headingFont = nullptr;
  HBRUSH backgroundBrush = nullptr;
  HBRUSH sidebarBrush = nullptr;
  HBRUSH panelBrush = nullptr;
  HBRUSH raisedBrush = nullptr;
  Page page = Page::Home;
  std::wstring workspace;
  std::wstring theme = L"arena";
  std::wstring version = L"0.1.24";
  fs::path themeFile;
  Palette palette{};
  std::vector<FileItem> files;
  HWND header = nullptr;
  HWND subtitle = nullptr;
  HWND navHome = nullptr;
  HWND navWorkspace = nullptr;
  HWND navAppearance = nullptr;
  HWND returnButton = nullptr;
  HWND homeStatus = nullptr;
  HWND homeIntro = nullptr;
  HWND homeWorkspace = nullptr;
  HWND homeChooseButton = nullptr;
  HWND homeAppearanceButton = nullptr;
  HWND homeScope = nullptr;
  HWND workspaceHeading = nullptr;
  HWND workspacePath = nullptr;
  HWND chooseButton = nullptr;
  HWND refreshButton = nullptr;
  HWND fileList = nullptr;
  HWND previewHeading = nullptr;
  HWND previewMeta = nullptr;
  HWND preview = nullptr;
  HWND appearanceHeading = nullptr;
  HWND themeLabel = nullptr;
  HWND themeSelect = nullptr;
  HWND themeHelp = nullptr;
  HWND footer = nullptr;
};

AppState g;

struct ThemeOption {
  const wchar_t* id;
  const wchar_t* label;
  Palette palette;
};

const ThemeOption kThemes[] = {
  {L"arena", L"Electric blue", {RGB(7, 16, 31), RGB(9, 23, 46), RGB(13, 27, 52), RGB(20, 41, 74), RGB(238, 246, 255), RGB(157, 183, 210), RGB(54, 199, 255), RGB(5, 22, 36), RGB(71, 127, 171)}},
  {L"violet", L"Violet night", {RGB(15, 10, 27), RGB(24, 16, 43), RGB(31, 21, 51), RGB(45, 29, 72), RGB(247, 240, 255), RGB(196, 178, 220), RGB(194, 144, 255), RGB(26, 12, 43), RGB(123, 91, 159)}},
  {L"forest", L"Forest dusk", {RGB(7, 20, 14), RGB(10, 32, 22), RGB(15, 43, 29), RGB(22, 58, 39), RGB(234, 249, 239), RGB(167, 202, 176), RGB(101, 221, 150), RGB(5, 28, 17), RGB(72, 132, 92)}},
  {L"amber", L"Warm amber", {RGB(24, 15, 7), RGB(38, 24, 11), RGB(49, 31, 14), RGB(67, 42, 19), RGB(255, 244, 224), RGB(215, 191, 153), RGB(246, 187, 91), RGB(38, 22, 5), RGB(145, 108, 52)}},
  {L"high-contrast", L"High contrast", {RGB(0, 0, 0), RGB(0, 0, 0), RGB(8, 8, 8), RGB(24, 24, 24), RGB(255, 255, 255), RGB(238, 238, 238), RGB(112, 226, 255), RGB(0, 0, 0), RGB(255, 255, 255)}},
};

const ThemeOption* findTheme(const std::wstring& id) {
  for (const auto& theme : kThemes) {
    if (id == theme.id) return &theme;
  }
  return &kThemes[0];
}

std::wstring argumentValue(const std::vector<std::wstring>& args, const std::wstring& name) {
  for (size_t i = 0; i + 1 < args.size(); ++i) {
    if (args[i] == name) return args[i + 1];
  }
  return L"";
}

std::string toUtf8(const std::wstring& value) {
  if (value.empty()) return {};
  const int size = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
  if (size <= 0) return {};
  std::string result(static_cast<size_t>(size), '\0');
  if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), size, nullptr, nullptr) != size) return {};
  return result;
}

bool writeUtf8Atomically(const fs::path& target, const std::string& contents) {
  if (target.empty()) return false;
  std::error_code ec;
  if (!target.parent_path().empty()) fs::create_directories(target.parent_path(), ec);
  if (ec) return false;

  fs::path temporary = target;
  temporary += L".tmp";
  {
    std::ofstream output(temporary, std::ios::binary | std::ios::trunc);
    if (!output) return false;
    output.write(contents.data(), static_cast<std::streamsize>(contents.size()));
    output.flush();
    if (!output) {
      output.close();
      DeleteFileW(temporary.c_str());
      return false;
    }
  }
  if (!MoveFileExW(temporary.c_str(), target.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
    DeleteFileW(temporary.c_str());
    return false;
  }
  return true;
}

HWND createControl(const wchar_t* className, const wchar_t* text, DWORD style, int id, int exStyle = 0) {
  HWND control = CreateWindowExW(
    exStyle,
    className,
    text,
    WS_CHILD | style,
    0, 0, 0, 0,
    g.window,
    reinterpret_cast<HMENU>(static_cast<INT_PTR>(id)),
    g.instance,
    nullptr);
  if (control && g.font) SendMessageW(control, WM_SETFONT, reinterpret_cast<WPARAM>(g.font), TRUE);
  return control;
}

HWND createLabel(const wchar_t* text, DWORD style = SS_LEFT) {
  return createControl(L"STATIC", text, WS_VISIBLE | style, 0);
}

HWND createButton(const wchar_t* text, int id) {
  return createControl(L"BUTTON", text, WS_VISIBLE | BS_OWNERDRAW | WS_TABSTOP, id);
}

void releaseBrushes() {
  if (g.backgroundBrush) DeleteObject(g.backgroundBrush);
  if (g.sidebarBrush) DeleteObject(g.sidebarBrush);
  if (g.panelBrush) DeleteObject(g.panelBrush);
  if (g.raisedBrush) DeleteObject(g.raisedBrush);
  g.backgroundBrush = CreateSolidBrush(g.palette.background);
  g.sidebarBrush = CreateSolidBrush(g.palette.sidebar);
  g.panelBrush = CreateSolidBrush(g.palette.panel);
  g.raisedBrush = CreateSolidBrush(g.palette.raised);
  if (g.window && g.backgroundBrush) SetClassLongPtrW(g.window, GCLP_HBRBACKGROUND, reinterpret_cast<LONG_PTR>(g.backgroundBrush));
}

void destroyGraphicsResources() {
  if (g.backgroundBrush) DeleteObject(g.backgroundBrush);
  if (g.sidebarBrush) DeleteObject(g.sidebarBrush);
  if (g.panelBrush) DeleteObject(g.panelBrush);
  if (g.raisedBrush) DeleteObject(g.raisedBrush);
  if (g.font) DeleteObject(g.font);
  if (g.headingFont) DeleteObject(g.headingFont);
  g.backgroundBrush = nullptr;
  g.sidebarBrush = nullptr;
  g.panelBrush = nullptr;
  g.raisedBrush = nullptr;
  g.font = nullptr;
  g.headingFont = nullptr;
}

bool setTheme(const std::wstring& id, bool persist) {
  const auto* theme = findTheme(id);
  g.theme = theme->id;
  g.palette = theme->palette;
  releaseBrushes();
  if (g.themeSelect) {
    for (int i = 0; i < static_cast<int>(std::size(kThemes)); ++i) {
      if (g.theme == kThemes[i].id) {
        SendMessageW(g.themeSelect, CB_SETCURSEL, i, 0);
        break;
      }
    }
  }
  bool saved = true;
  if (persist) saved = writeUtf8Atomically(g.themeFile, toUtf8(g.theme));
  if (g.window) InvalidateRect(g.window, nullptr, TRUE);
  return saved;
}

void showPage(Page page) {
  g.page = page;
  const bool home = page == Page::Home;
  const bool workspace = page == Page::Workspace;
  const bool appearance = page == Page::Appearance;
  for (HWND control : {g.homeStatus, g.homeIntro, g.homeWorkspace, g.homeChooseButton, g.homeAppearanceButton, g.homeScope}) {
    if (control) ShowWindow(control, home ? SW_SHOW : SW_HIDE);
  }
  for (HWND control : {g.workspaceHeading, g.workspacePath, g.chooseButton, g.refreshButton, g.fileList, g.previewHeading, g.previewMeta, g.preview}) {
    if (control) ShowWindow(control, workspace ? SW_SHOW : SW_HIDE);
  }
  for (HWND control : {g.appearanceHeading, g.themeLabel, g.themeSelect, g.themeHelp}) {
    if (control) ShowWindow(control, appearance ? SW_SHOW : SW_HIDE);
  }
  if (g.window) {
    InvalidateRect(g.window, nullptr, TRUE);
    UpdateWindow(g.window);
  }
}

void setStatus(const std::wstring& text) {
  if (g.footer) SetWindowTextW(g.footer, text.c_str());
}

std::wstring fileNameForList(const FileItem& item) {
  return item.directory ? L"[Folder]  " + item.name : item.name;
}

bool isProtectedWorkspaceName(const std::wstring& original, bool directory) {
  std::wstring name = original;
  std::transform(name.begin(), name.end(), name.begin(), [](wchar_t value) { return static_cast<wchar_t>(std::towlower(value)); });
  constexpr const wchar_t* blockedDirectories[] = {
    L".git", L".arena-local", L".aws", L".ssh", L".gnupg", L"node_modules",
    L".venv", L"venv", L"__pycache__", L".next", L".nuxt", L".cache", L".local",
    L"dist", L"build", L"coverage", L"target",
  };
  if (directory && std::any_of(std::begin(blockedDirectories), std::end(blockedDirectories), [&](const wchar_t* blocked) { return name == blocked; })) return true;
  if (name == L".env" || name.rfind(L".env.", 0) == 0 || name == L".npmrc" || name == L".pypirc" || name == L".netrc") return true;
  for (const wchar_t* prefix : {L"credential", L"credentials"}) {
    const size_t length = std::wcslen(prefix);
    if (name.rfind(prefix, 0) == 0 && (name.size() == length || name[length] == L'.')) return true;
  }
  for (const wchar_t* keyName : {L"id_rsa", L"id_dsa", L"id_ecdsa", L"id_ed25519"}) {
    if (name == keyName || name == std::wstring(keyName) + L".pub") return true;
  }
  for (const wchar_t* extension : {L".pem", L".key", L".p12", L".pfx", L".kdbx"}) {
    const size_t length = std::wcslen(extension);
    if (name.size() >= length && name.compare(name.size() - length, length, extension) == 0) return true;
  }
  return name.rfind(L".arena-local-instructions-", 0) == 0 && name.size() >= 4 && name.compare(name.size() - 4, 4, L".tmp") == 0;
}

bool isReparsePoint(const fs::path& path) {
  const DWORD attrs = GetFileAttributesW(path.c_str());
  return attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
}

void clearPreview(const std::wstring& title, const std::wstring& message) {
  if (g.previewHeading) SetWindowTextW(g.previewHeading, title.c_str());
  if (g.previewMeta) SetWindowTextW(g.previewMeta, L"READ ONLY / LOCAL FILE");
  if (g.preview) SetWindowTextW(g.preview, message.c_str());
}

void showFilePreview(size_t index) {
  if (index >= g.files.size()) return;
  const auto& item = g.files[index];
  if (item.directory) {
    clearPreview(item.name, L"Folder navigation is not implemented in this beta. Use Choose folder to select that directory for read-only preview.");
    return;
  }

  const fs::path candidate = fs::path(g.workspace) / item.name;
  HANDLE file = CreateFileW(
    candidate.c_str(),
    GENERIC_READ,
    FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
    nullptr,
    OPEN_EXISTING,
    FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_SEQUENTIAL_SCAN,
    nullptr);
  if (file == INVALID_HANDLE_VALUE) {
    clearPreview(item.name, L"Could not open this file. It may have moved or the current user may not have read access.");
    return;
  }

  BY_HANDLE_FILE_INFORMATION info{};
  LARGE_INTEGER size{};
  const bool safeInfo = GetFileInformationByHandle(file, &info)
    && !(info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)
    && !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)
    && GetFileSizeEx(file, &size);
  if (!safeInfo) {
    CloseHandle(file);
    clearPreview(item.name, L"This entry is not a regular, non-link file.");
    return;
  }
  if (size.QuadPart < 0 || size.QuadPart > kMaxPreviewBytes) {
    CloseHandle(file);
    clearPreview(item.name, L"This beta previews text files up to 256 KiB. The selected file is larger.");
    return;
  }

  std::string bytes(static_cast<size_t>(size.QuadPart), '\0');
  DWORD bytesRead = 0;
  const BOOL readOk = bytes.empty() || ReadFile(file, bytes.data(), static_cast<DWORD>(bytes.size()), &bytesRead, nullptr);
  CloseHandle(file);
  if (!readOk || bytesRead != bytes.size()) {
    clearPreview(item.name, L"The file could not be read completely.");
    return;
  }
  if (bytes.find('\0') != std::string::npos) {
    clearPreview(item.name, L"This looks like a binary file. Binary previews are disabled in the beta.");
    return;
  }

  const int required = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, bytes.data(), static_cast<int>(bytes.size()), nullptr, 0);
  if (required <= 0 && !bytes.empty()) {
    clearPreview(item.name, L"This file is not valid UTF-8 text and is not displayed in the beta.");
    return;
  }
  std::wstring text(static_cast<size_t>(required), L'\0');
  if (required > 0) MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, bytes.data(), static_cast<int>(bytes.size()), text.data(), required);
  if (g.previewHeading) SetWindowTextW(g.previewHeading, item.name.c_str());
  if (g.previewMeta) {
    const std::wstring meta = std::to_wstring(size.QuadPart) + L" bytes / UTF-8 / READ ONLY";
    SetWindowTextW(g.previewMeta, meta.c_str());
  }
  if (g.preview) SetWindowTextW(g.preview, text.c_str());
}

void refreshWorkspace() {
  if (!g.fileList) return;
  SendMessageW(g.fileList, LB_RESETCONTENT, 0, 0);
  g.files.clear();
  if (g.workspace.empty()) {
    clearPreview(L"No workspace selected", L"Choose a local folder to list and preview text files.");
    setStatus(L"Choose a folder to begin. Files stay read-only in this beta.");
    return;
  }

  std::error_code ec;
  const fs::path root = fs::weakly_canonical(fs::path(g.workspace), ec);
  if (ec || !fs::is_directory(root, ec) || ec) {
    clearPreview(L"Workspace unavailable", L"The selected folder could not be opened. Choose another local folder.");
    setStatus(L"Workspace is unavailable.");
    return;
  }
  g.workspace = root.wstring();
  if (g.workspacePath) SetWindowTextW(g.workspacePath, g.workspace.c_str());
  if (g.homeWorkspace) SetWindowTextW(g.homeWorkspace, g.workspace.c_str());

  std::vector<FileItem> found;
  size_t scanned = 0;
  fs::directory_iterator it(root, fs::directory_options::skip_permission_denied, ec), end;
  for (; it != end && !ec && scanned < kMaxWorkspaceEntries; it.increment(ec), ++scanned) {
    const fs::path path = it->path();
    if (isReparsePoint(path)) continue;
    const std::wstring name = path.filename().wstring();
    if (name.empty() || name == L"." || name == L"..") continue;
    const DWORD attrs = GetFileAttributesW(path.c_str());
    if (attrs == INVALID_FILE_ATTRIBUTES) continue;
    const bool directory = (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0;
    if (isProtectedWorkspaceName(name, directory)) continue;
    found.push_back({name, directory});
  }
  const bool truncated = !ec && scanned == kMaxWorkspaceEntries && it != end;
  std::sort(found.begin(), found.end(), [](const FileItem& a, const FileItem& b) {
    if (a.directory != b.directory) return a.directory > b.directory;
    return CompareStringOrdinal(a.name.c_str(), -1, b.name.c_str(), -1, TRUE) == CSTR_LESS_THAN;
  });
  g.files = std::move(found);
  for (const auto& item : g.files) {
    const std::wstring label = fileNameForList(item);
    SendMessageW(g.fileList, LB_ADDSTRING, 0, reinterpret_cast<LPARAM>(label.c_str()));
  }
  clearPreview(L"Read-only preview", L"Select a text file to view its contents. The beta never follows symbolic links or reparse points, and it hides common credential files and build/cache folders.");
  if (truncated) setStatus(L"First 400 entries shown / immediate folder only / read-only");
  else setStatus(std::to_wstring(g.files.size()) + L" entries shown / immediate folder only / read-only");
}

bool chooseWorkspace() {
  IFileOpenDialog* dialog = nullptr;
  HRESULT hr = CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog));
  if (FAILED(hr) || !dialog) return false;
  bool selectedNewFolder = false;
  FILEOPENDIALOGOPTIONS options{};
  if (SUCCEEDED(dialog->GetOptions(&options))) dialog->SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
  hr = dialog->Show(g.window);
  if (SUCCEEDED(hr)) {
    IShellItem* item = nullptr;
    if (SUCCEEDED(dialog->GetResult(&item)) && item) {
      PWSTR path = nullptr;
      if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &path)) && path) {
        std::error_code ec;
        const fs::path canonical = fs::weakly_canonical(fs::path(path), ec);
        if (!ec && fs::is_directory(canonical, ec) && !ec) {
          g.workspace = canonical.wstring();
          selectedNewFolder = true;
        }
        CoTaskMemFree(path);
      }
      item->Release();
    }
  }
  dialog->Release();
  if (g.workspacePath) SetWindowTextW(g.workspacePath, g.workspace.c_str());
  if (g.homeWorkspace) SetWindowTextW(g.homeWorkspace, g.workspace.empty() ? L"No folder selected" : g.workspace.c_str());
  refreshWorkspace();
  if (selectedNewFolder) setStatus(L"Workspace selection stays in the C++ beta and does not change Electron's Arena access scope.");
  return !g.workspace.empty();
}

void setWindowLayout(int width, int height) {
  const int contentX = kSidebarWidth + 34;
  const int contentWidth = std::max(420, width - contentX - 34);
  MoveWindow(g.header, 28, 18, kSidebarWidth - 45, 34, TRUE);
  MoveWindow(g.subtitle, 28, 52, kSidebarWidth - 44, 42, TRUE);
  MoveWindow(g.navHome, 18, 124, kSidebarWidth - 36, 42, TRUE);
  MoveWindow(g.navWorkspace, 18, 174, kSidebarWidth - 36, 42, TRUE);
  MoveWindow(g.navAppearance, 18, 224, kSidebarWidth - 36, 42, TRUE);
  MoveWindow(g.returnButton, 18, height - 74, kSidebarWidth - 36, 42, TRUE);
  MoveWindow(g.footer, kSidebarWidth + 34, height - 40, contentWidth, 22, TRUE);

  MoveWindow(g.homeStatus, contentX, 42, contentWidth, 26, TRUE);
  MoveWindow(g.homeIntro, contentX, 94, contentWidth, 96, TRUE);
  MoveWindow(g.homeWorkspace, contentX, 218, contentWidth, 44, TRUE);
  MoveWindow(g.homeChooseButton, contentX, 276, 210, 42, TRUE);
  MoveWindow(g.homeAppearanceButton, contentX + 224, 276, 210, 42, TRUE);
  MoveWindow(g.homeScope, contentX, 350, contentWidth, 128, TRUE);

  MoveWindow(g.workspaceHeading, contentX, 28, contentWidth, 34, TRUE);
  MoveWindow(g.workspacePath, contentX, 70, contentWidth, 28, TRUE);
  MoveWindow(g.chooseButton, contentX, 108, 178, 40, TRUE);
  MoveWindow(g.refreshButton, contentX + 190, 108, 136, 40, TRUE);
  const int workspaceTop = 168;
  const int availableHeight = std::max(180, height - workspaceTop - 65);
  const int listWidth = std::clamp(contentWidth * 34 / 100, 240, 360);
  MoveWindow(g.fileList, contentX, workspaceTop, listWidth, availableHeight, TRUE);
  MoveWindow(g.previewHeading, contentX + listWidth + 20, workspaceTop, contentWidth - listWidth - 20, 28, TRUE);
  MoveWindow(g.previewMeta, contentX + listWidth + 20, workspaceTop + 32, contentWidth - listWidth - 20, 22, TRUE);
  MoveWindow(g.preview, contentX + listWidth + 20, workspaceTop + 62, contentWidth - listWidth - 20, availableHeight - 62, TRUE);

  MoveWindow(g.appearanceHeading, contentX, 36, contentWidth, 36, TRUE);
  MoveWindow(g.themeLabel, contentX, 104, 280, 28, TRUE);
  MoveWindow(g.themeSelect, contentX, 142, 300, 38, TRUE);
  MoveWindow(g.themeHelp, contentX, 202, contentWidth, 105, TRUE);
}

void createControls(AppState& state) {
  state.header = createLabel(L"ARENA LOCAL", SS_LEFT);
  state.subtitle = createLabel(L"NATIVE C++ BETA\nWindows x64 / early access", SS_LEFT);
  state.navHome = createButton(L"Overview", IdNavHome);
  state.navWorkspace = createButton(L"Workspace", IdNavWorkspace);
  state.navAppearance = createButton(L"Appearance", IdNavAppearance);
  state.returnButton = createButton(L"Return to Electron", IdReturnToElectron);
  state.homeStatus = createLabel(L"C++ BETA  /  WINDOWS X64", SS_LEFT);
  state.homeIntro = createLabel(L"This is an early, native C++ build of Arena Local. It is deliberately limited while the port is in progress. Your full Electron app remains running in the background as a fallback.", SS_LEFT);
  state.homeWorkspace = createLabel(L"Workspace: no folder selected", SS_LEFT);
  state.homeChooseButton = createButton(L"Choose workspace", IdChooseWorkspace);
  state.homeAppearanceButton = createButton(L"Open appearance", IdNavAppearance);
  state.homeScope = createLabel(L"BETA SCOPE\nIncluded: native dashboard, scoped folder listing, read-only UTF-8 text preview, and local themes.\nNot ported yet: remote bridge/tunnel, approval queue, Git/GitHub, web tools, and Roblox Studio MCP.\nSafety: previews are limited to 256 KiB; links, credential files, and build/cache folders are skipped. No writes or shell commands run in this beta.\nThe selected folder is local to this beta and never changes Electron's Arena access scope.", SS_LEFT);

  state.workspaceHeading = createLabel(L"WORKSPACE / READ ONLY", SS_LEFT);
  state.workspacePath = createLabel(L"No folder selected", SS_LEFT);
  state.chooseButton = createButton(L"Choose folder", IdChooseWorkspace);
  state.refreshButton = createButton(L"Refresh", IdRefreshWorkspace);
  state.fileList = createControl(L"LISTBOX", L"", WS_VISIBLE | WS_VSCROLL | LBS_NOTIFY | LBS_NOINTEGRALHEIGHT | LBS_HASSTRINGS | WS_BORDER, IdFileList, WS_EX_CLIENTEDGE);
  state.previewHeading = createLabel(L"Read-only preview", SS_LEFT);
  state.previewMeta = createLabel(L"Select a text file to view it.", SS_LEFT);
  state.preview = createControl(L"EDIT", L"Select a file from the folder list. This beta cannot edit or execute files.", WS_VISIBLE | WS_VSCROLL | ES_MULTILINE | ES_AUTOVSCROLL | ES_READONLY | ES_NOHIDESEL, 0, WS_EX_CLIENTEDGE);
  if (state.preview) SendMessageW(state.preview, EM_SETLIMITTEXT, kMaxPreviewBytes, 0);

  state.appearanceHeading = createLabel(L"APPEARANCE", SS_LEFT);
  state.themeLabel = createLabel(L"Choose a native beta theme", SS_LEFT);
  state.themeSelect = createControl(L"COMBOBOX", L"", WS_VISIBLE | WS_VSCROLL | CBS_DROPDOWNLIST | WS_TABSTOP, IdThemeSelect, WS_EX_CLIENTEDGE);
  for (int i = 0; i < static_cast<int>(std::size(kThemes)); ++i) {
    SendMessageW(state.themeSelect, CB_ADDSTRING, 0, reinterpret_cast<LPARAM>(kThemes[i].label));
    if (g.theme == kThemes[i].id) SendMessageW(state.themeSelect, CB_SETCURSEL, i, 0);
  }
  state.themeHelp = createLabel(L"Theme choice is synced back to Electron when you return. Workspace selection stays inside this beta and never changes Electron's remote workspace. The C++ beta stores no tokens or credentials and cannot change Electron permissions.", SS_LEFT);
  state.footer = createLabel(L"Read-only local beta / close this window to return to Electron", SS_LEFT);

  for (HWND control : {state.fileList, state.preview, state.themeSelect}) {
    if (control && state.font) SendMessageW(control, WM_SETFONT, reinterpret_cast<WPARAM>(state.font), TRUE);
  }
  for (HWND control : {state.header, state.workspaceHeading, state.appearanceHeading}) {
    if (control && state.headingFont) SendMessageW(control, WM_SETFONT, reinterpret_cast<WPARAM>(state.headingFont), TRUE);
  }
  showPage(Page::Home);
}

LRESULT CALLBACK windowProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
  AppState* state = reinterpret_cast<AppState*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
  if (message == WM_NCCREATE) {
    auto* create = reinterpret_cast<CREATESTRUCTW*>(lParam);
    state = static_cast<AppState*>(create->lpCreateParams);
    state->window = hwnd;
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(state));
  }
  if (!state) return DefWindowProcW(hwnd, message, wParam, lParam);

  switch (message) {
    case WM_CREATE:
      state->font = CreateFontW(-16, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_DONTCARE, L"Segoe UI");
      state->headingFont = CreateFontW(-23, 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_DONTCARE, L"Segoe UI");
      createControls(*state);
      if (!state->workspace.empty()) refreshWorkspace();
      return 0;
    case WM_SIZE:
      setWindowLayout(LOWORD(lParam), HIWORD(lParam));
      return 0;
    case WM_GETMINMAXINFO: {
      auto* info = reinterpret_cast<MINMAXINFO*>(lParam);
      info->ptMinTrackSize.x = 850;
      info->ptMinTrackSize.y = 600;
      return 0;
    }
    case WM_ERASEBKGND: {
      RECT rect{};
      GetClientRect(hwnd, &rect);
      FillRect(reinterpret_cast<HDC>(wParam), &rect, state->backgroundBrush);
      RECT sidebar{0, 0, kSidebarWidth, rect.bottom};
      FillRect(reinterpret_cast<HDC>(wParam), &sidebar, state->sidebarBrush);
      return 1;
    }
    case WM_CTLCOLORSTATIC: {
      HDC dc = reinterpret_cast<HDC>(wParam);
      SetTextColor(dc, state->palette.text);
      SetBkMode(dc, TRANSPARENT);
      return reinterpret_cast<LRESULT>(GetStockObject(NULL_BRUSH));
    }
    case WM_CTLCOLOREDIT:
    case WM_CTLCOLORLISTBOX:
    case WM_CTLCOLORBTN: {
      HDC dc = reinterpret_cast<HDC>(wParam);
      SetTextColor(dc, state->palette.text);
      SetBkColor(dc, state->palette.panel);
      return reinterpret_cast<LRESULT>(state->panelBrush);
    }
    case WM_DRAWITEM: {
      auto* item = reinterpret_cast<DRAWITEMSTRUCT*>(lParam);
      const bool selectedPage = (item->CtlID == IdNavHome && state->page == Page::Home)
        || (item->CtlID == IdNavWorkspace && state->page == Page::Workspace)
        || (item->CtlID == IdNavAppearance && state->page == Page::Appearance);
      const bool pressed = (item->itemState & ODS_SELECTED) != 0;
      const COLORREF fill = selectedPage ? state->palette.accent : (pressed ? state->palette.sidebar : state->palette.raised);
      const COLORREF text = selectedPage ? state->palette.accentText : state->palette.text;
      HBRUSH brush = CreateSolidBrush(fill);
      FillRect(item->hDC, &item->rcItem, brush);
      DeleteObject(brush);
      HPEN pen = CreatePen(PS_SOLID, 1, selectedPage ? state->palette.accent : state->palette.border);
      HGDIOBJ oldPen = SelectObject(item->hDC, pen);
      HGDIOBJ oldBrush = SelectObject(item->hDC, GetStockObject(NULL_BRUSH));
      Rectangle(item->hDC, item->rcItem.left, item->rcItem.top, item->rcItem.right, item->rcItem.bottom);
      SelectObject(item->hDC, oldPen);
      SelectObject(item->hDC, oldBrush);
      DeleteObject(pen);
      SetBkMode(item->hDC, TRANSPARENT);
      SetTextColor(item->hDC, text);
      RECT textRect = item->rcItem;
      InflateRect(&textRect, -12, 0);
      const int length = GetWindowTextLengthW(item->hwndItem);
      std::wstring caption(static_cast<size_t>(length) + 1, L'\0');
      GetWindowTextW(item->hwndItem, caption.data(), length + 1);
      DrawTextW(item->hDC, caption.c_str(), -1, &textRect, DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
      if (item->itemState & ODS_FOCUS) DrawFocusRect(item->hDC, &textRect);
      return TRUE;
    }
    case WM_COMMAND: {
      const int id = LOWORD(wParam);
      const int notification = HIWORD(wParam);
      if (notification == 0 && id == IdNavHome) showPage(Page::Home);
      else if (notification == 0 && id == IdNavWorkspace) showPage(Page::Workspace);
      else if (notification == 0 && id == IdNavAppearance) showPage(Page::Appearance);
      else if (notification == 0 && id == IdReturnToElectron) DestroyWindow(hwnd);
      else if (notification == 0 && id == IdChooseWorkspace) {
        if (!chooseWorkspace()) setStatus(L"Folder selection cancelled or unavailable.");
        showPage(Page::Workspace);
      } else if (notification == 0 && id == IdRefreshWorkspace) refreshWorkspace();
      else if (id == IdFileList && notification == LBN_SELCHANGE) {
        const LRESULT selected = SendMessageW(state->fileList, LB_GETCURSEL, 0, 0);
        if (selected != LB_ERR) showFilePreview(static_cast<size_t>(selected));
      } else if (id == IdThemeSelect && notification == CBN_SELCHANGE) {
        const LRESULT selected = SendMessageW(state->themeSelect, CB_GETCURSEL, 0, 0);
        if (selected >= 0 && static_cast<size_t>(selected) < std::size(kThemes)) {
          const bool saved = setTheme(kThemes[selected].id, true);
          setStatus(saved
            ? std::wstring(L"Theme saved: ") + kThemes[selected].label + L" / will sync to Electron when you return"
            : L"Theme applied for this session, but could not be synced to Electron.");
        }
      }
      return 0;
    }
    case WM_DESTROY:
      PostQuitMessage(0);
      return 0;
    default:
      return DefWindowProcW(hwnd, message, wParam, lParam);
  }
}

} // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int showCommand) {
  const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  INITCOMMONCONTROLSEX controls{sizeof(controls), ICC_STANDARD_CLASSES};
  InitCommonControlsEx(&controls);

  int argc = 0;
  LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  std::vector<std::wstring> args;
  for (int i = 0; argv && i < argc; ++i) args.emplace_back(argv[i]);
  if (argv) LocalFree(argv);

  g.instance = instance;
  g.workspace = argumentValue(args, L"--workspace");
  g.theme = argumentValue(args, L"--theme");
  if (g.theme.empty()) g.theme = L"arena";
  g.version = argumentValue(args, L"--version");
  if (g.version.empty()) g.version = L"0.1.24";
  const std::wstring themePath = argumentValue(args, L"--theme-file");
  if (!themePath.empty()) g.themeFile = fs::path(themePath);
  if (!g.workspace.empty()) {
    std::error_code ec;
    const fs::path canonical = fs::weakly_canonical(fs::path(g.workspace), ec);
    if (!ec && fs::is_directory(canonical, ec) && !ec) g.workspace = canonical.wstring();
    else g.workspace.clear();
  }
  if (g.workspace.empty()) {
    PWSTR documents = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Documents, KF_FLAG_DEFAULT, nullptr, &documents)) && documents) {
      g.workspace = documents;
      CoTaskMemFree(documents);
    }
  }
  setTheme(g.theme, false);

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.style = CS_HREDRAW | CS_VREDRAW;
  wc.lpfnWndProc = windowProc;
  wc.hInstance = instance;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
  wc.hbrBackground = g.backgroundBrush;
  wc.lpszClassName = kWindowClass;
  if (!RegisterClassExW(&wc)) {
    destroyGraphicsResources();
    if (SUCCEEDED(com)) CoUninitialize();
    return 1;
  }

  const std::wstring title = L"Arena Local C++ Beta " + g.version;
  HWND window = CreateWindowExW(
    0,
    kWindowClass,
    title.c_str(),
    WS_OVERLAPPEDWINDOW,
    CW_USEDEFAULT,
    CW_USEDEFAULT,
    1160,
    790,
    nullptr,
    nullptr,
    instance,
    &g);
  if (!window) {
    UnregisterClassW(kWindowClass, instance);
    destroyGraphicsResources();
    if (SUCCEEDED(com)) CoUninitialize();
    return 1;
  }
  ShowWindow(window, showCommand);
  UpdateWindow(window);

  MSG message{};
  while (GetMessageW(&message, nullptr, 0, 0) > 0) {
    TranslateMessage(&message);
    DispatchMessageW(&message);
  }
  UnregisterClassW(kWindowClass, instance);
  destroyGraphicsResources();
  if (SUCCEEDED(com)) CoUninitialize();
  return static_cast<int>(message.wParam);
}
