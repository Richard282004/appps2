Unicode true
!include "MUI2.nsh"
!ifndef VERSION
  !define VERSION "1.4.0"
!endif
Name "OPL Transfer"
BrandingText "OPL Transfer ${VERSION} - Richard Lagos"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1034 "ProductName" "OPL Transfer"
VIAddVersionKey /LANG=1034 "CompanyName" "Richard Lagos"
VIAddVersionKey /LANG=1034 "FileDescription" "Instalador de OPL Transfer"
VIAddVersionKey /LANG=1034 "LegalCopyright" "(c) 2026 Richard Lagos"
VIAddVersionKey /LANG=1034 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1034 "ProductVersion" "${VERSION}"
OutFile "dist\OPL-Transfer-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\OPL Transfer"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "build\icon.ico"
!define MUI_UNICON "build\icon.ico"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\OPL Transfer.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir OPL Transfer"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Spanish"
Section "Instalar"
  SetOutPath "$INSTDIR"
  File /r "dist\win-unpacked\*.*"
  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  CreateDirectory "$SMPROGRAMS\OPL Transfer"
  CreateShortcut "$SMPROGRAMS\OPL Transfer\OPL Transfer.lnk" "$INSTDIR\OPL Transfer.exe"
  CreateShortcut "$SMPROGRAMS\OPL Transfer\Desinstalar.lnk" "$INSTDIR\Desinstalar.exe"
  CreateShortcut "$DESKTOP\OPL Transfer.lnk" "$INSTDIR\OPL Transfer.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OPLTransfer" "DisplayName" "OPL Transfer"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OPLTransfer" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OPLTransfer" "DisplayIcon" "$INSTDIR\OPL Transfer.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OPLTransfer" "Publisher" "Richard"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OPLTransfer" "DisplayVersion" "${VERSION}"
SectionEnd
Section "Uninstall"
  RMDir /r "$INSTDIR"
  RMDir /r "$SMPROGRAMS\OPL Transfer"
  Delete "$DESKTOP\OPL Transfer.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OPLTransfer"
SectionEnd
