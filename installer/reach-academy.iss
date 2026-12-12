; 无垠学堂 客户端安装脚本（Inno Setup 6）
; 编译：ISCC.exe reach-academy.iss
; 产物：E:\插件\_release\无垠学堂-Setup-0.1.1.exe
;
; 设计取舍：
;   - PrivilegesRequired=lowest + 装到 %LOCALAPPDATA%\Programs\无垠学堂
;     与 VS Code 用户安装版一致，普通账号也能装，不弹 UAC
;   - 卸载项写 HKCU，控制面板「添加或删除程序」可见
;   - 压缩用 lzma2/normal + solid：1.3 GB、近 3 万文件，ultra64 会跑到半小时以上

#define MyAppName "无垠学堂"
#define MyAppVersion "0.1.9"
#define MyAppPublisher "Raysun"
#define MyAppExeName "无垠学堂.exe"
#define MySrcDir "E:\插件\无垠学堂"

[Setup]
AppId={{6F7A0F8F-6784-46DF-AADF-921AE2AD44A6}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=E:\插件\_release
OutputBaseFilename=无垠学堂-Setup-0.1.9
SetupIconFile=E:\插件\reach-academy-client\assets\reach-icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
RestartApplications=no
DisableWelcomePage=no
LicenseFile=
InfoBeforeFile=

[Languages]
Name: "cn"; MessagesFile: "E:\插件\reach-academy-client\installer\ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加任务："; Flags: unchecked

[Files]
Source: "{#MySrcDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*.log,*.bak*,debug.log,unins000.exe,unins000.dat"

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "立即启动 {#MyAppName}"; Flags: nowait postinstall skipifsilent
