Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

Var AutoUpdate

!define APPNAME "Blubbo"
!ifndef VERSION
!define VERSION "1.0.5"
!endif
!define PUBLISHER "Blubbo"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Blubbo"

Name "${APPNAME}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Blubbo"
InstallDirRegKey HKCU "Software\Blubbo" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "Blubbo ${VERSION}"
ShowInstDetails nevershow

!define MUI_ICON "blubbo.ico"
!define MUI_UNICON "blubbo.ico"
!define MUI_ABORTWARNING

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Blubbo.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动 Blubbo"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  StrCpy $AutoUpdate "0"
  ${GetParameters} $R0
  ${If} $R0 == "/S /BLUBBOUPDATE"
  ${OrIf} $R0 == "/BLUBBOUPDATE"
    StrCpy $AutoUpdate "1"
  ${EndIf}
  ; Close a running Blubbo so files can be replaced during upgrades.
  nsExec::ExecToLog 'taskkill /F /T /IM Blubbo.exe'
  Sleep 800
FunctionEnd

Section "Blubbo" SecMain
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  ; Remove old program files on upgrade, but never touch user data.
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\runtime"
  File "pkg\Blubbo.exe"
  File "pkg\BlubboSandbox.exe"
  File "blubbo.ico"
  SetOutPath "$INSTDIR\runtime"
  File /r "pkg\runtime\*.*"
  SetOutPath "$INSTDIR\app"
  File /r "pkg\app\*.*"
  SetOutPath "$INSTDIR"
  Delete "$INSTDIR\portable.txt"

  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Blubbo" "InstallDir" "$INSTDIR"

  CreateDirectory "$SMPROGRAMS\Blubbo"
  CreateShortcut "$SMPROGRAMS\Blubbo\Blubbo.lnk" "$INSTDIR\Blubbo.exe" "" "$INSTDIR\blubbo.ico" 0
  CreateShortcut "$SMPROGRAMS\Blubbo\卸载 Blubbo.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\blubbo.ico" 0
  CreateShortcut "$DESKTOP\Blubbo.lnk" "$INSTDIR\Blubbo.exe" "" "$INSTDIR\blubbo.ico" 0

  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "Blubbo"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\Blubbo.exe,0"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" "$0"
SectionEnd

Function .onInstSuccess
  ${If} $AutoUpdate == "1"
    SetOutPath "$INSTDIR"
    Exec '"$INSTDIR\Blubbo.exe"'
  ${EndIf}
FunctionEnd

Function un.onInit
  nsExec::ExecToLog 'taskkill /F /T /IM Blubbo.exe'
  Sleep 800
FunctionEnd

Section "Uninstall"
  SetShellVarContext current
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\runtime"
  Delete "$INSTDIR\Blubbo.exe"
  Delete "$INSTDIR\BlubboSandbox.exe"
  Delete "$INSTDIR\blubbo.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  Delete "$SMPROGRAMS\Blubbo\Blubbo.lnk"
  Delete "$SMPROGRAMS\Blubbo\卸载 Blubbo.lnk"
  RMDir "$SMPROGRAMS\Blubbo"
  Delete "$DESKTOP\Blubbo.lnk"

  DeleteRegKey HKCU "${UNINSTKEY}"
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Blubbo"
  ${If} $0 == '"$INSTDIR\Blubbo.exe" --background'
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Blubbo"
  ${EndIf}
  DeleteRegKey HKCU "Software\Blubbo"

  ${IfNot} ${Silent}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "是否同时删除 Blubbo 的用户数据（对话、模型设置、技能等）？$\r$\n$\r$\n数据位于：$APPDATA\Blubbo$\r$\n$\r$\n选择「否」将保留数据，以后重新安装可以继续使用。" /SD IDNO IDYES deleteData IDNO keepData
    deleteData:
      RMDir /r "$APPDATA\Blubbo"
      Goto doneData
    keepData:
    doneData:
  ${EndIf}
SectionEnd
