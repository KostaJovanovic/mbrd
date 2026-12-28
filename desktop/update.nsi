; mbrd - the small Windows update: puts a new app.asar and web\ into an installed
; copy. scripts/small-updates.mjs builds it, and updates.ts runs it once mbrd has
; quit, with MBRD_DIR (the install folder) and MBRD_RESTART in the environment.
;
; Everything is unpacked beside the old files first, then swapped in by renames,
; so a full disk or a locked file leaves the old version whole. mbrd starts again
; either way, and updates.ts takes the full installer when it is still the old one.
; No window: it takes a second or two.
;
; mbrd.exe stays the old file, and electron-builder writes app.asar's hash into it.
; Electron checks that only with its EnableEmbeddedAsarIntegrityValidation fuse on.
; Never turn that fuse on while this file exists: mbrd would not start after it.

Unicode true
SilentInstall silent
RequestExecutionLevel user
SetCompressor /SOLID lzma
Name "mbrd update"
OutFile "${OUT}"
!include LogicLib.nsh
!include "${LIST}"

!define RES "$INSTDIR\resources"
!define NEW "${RES}\update-new"
!define OLD "${RES}\update-old"

Var tries

; Rename, for up to 15 s: mbrd may still be closing, and a virus scanner may hold
; a new file. After 4 s what still runs from this folder is ended, as the full
; installer does (an AI app keeps mbrd.exe running as its MCP server). Leaves the
; error flag set when it could not.
!macro move FROM TO
  StrCpy $tries 0
  ${Do}
    ClearErrors
    Rename "${FROM}" "${TO}"
    ${IfNot} ${Errors}
      ${Break}
    ${EndIf}
    IntOp $tries $tries + 1
    ${If} $tries == 16
      ; Not Get-Process: this is a 32-bit PowerShell, which reads no path there.
      nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -C "Get-CimInstance Win32_Process | ? { $$_.ExecutablePath -eq (Join-Path $$env:MBRD_DIR 'mbrd.exe') } | % { Stop-Process -Id $$_.ProcessId -Force }"`
      Pop $0
    ${EndIf}
    ${If} $tries >= 60
      SetErrors
      ${Break}
    ${EndIf}
    Sleep 250
  ${Loop}
!macroend

!macro moveOrUndo FROM TO
  !insertmacro move "${FROM}" "${TO}"
  IfErrors undo
!macroend

!macro keep DIR
  !insertmacro moveOrUndo "${OLD}\web\${DIR}" "${NEW}\web\${DIR}"
!macroend

!macro giveBack DIR
  Rename "${NEW}\web\${DIR}" "${OLD}\web\${DIR}"
!macroend

Function start
  ; Out of the folders removed here, and where a shortcut starts it.
  SetOutPath "$INSTDIR"
  RMDir /r "${NEW}"
  RMDir /r "${OLD}"
  ReadEnvStr $0 MBRD_RESTART
  ${If} $0 == "1"
    Exec '"$INSTDIR\mbrd.exe" --updated'
  ${EndIf}
FunctionEnd

; A full disk ends the section by itself. Nothing has moved yet.
Function .onInstFailed
  Call start
FunctionEnd

Section
  ReadEnvStr $INSTDIR MBRD_DIR
  ${IfNot} ${FileExists} "$INSTDIR\mbrd.exe"
  ${OrIfNot} ${FileExists} "${RES}\app.asar"
    SetErrorLevel 2
    Quit
  ${EndIf}

  RMDir /r "${NEW}"
  RMDir /r "${OLD}"
  CreateDirectory "${OLD}"
  SetOutPath "${NEW}"
  ClearErrors
  File /r "${STAGE}\*"
  IfErrors undo
  SetOutPath "$INSTDIR"

  !insertmacro moveOrUndo "${RES}\app.asar" "${OLD}\app.asar"
  !insertmacro moveOrUndo "${RES}\web" "${OLD}\web"
  !insertmacro eachKept keep
  !insertmacro moveOrUndo "${NEW}\web" "${RES}\web"
  !insertmacro moveOrUndo "${NEW}\app.asar" "${RES}\app.asar"

  ; The version Windows Settings shows, if the entry there is this copy's.
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" UninstallString
  ${If} $0 == '"$INSTDIR\Uninstall mbrd.exe" /currentuser'
    WriteRegStr HKCU "${UNINSTALL_KEY}" DisplayName "mbrd ${VERSION}"
    WriteRegStr HKCU "${UNINSTALL_KEY}" DisplayVersion "${VERSION}"
  ${EndIf}
  Call start
  Return

  undo:
  ${If} ${FileExists} "${OLD}\web\*"
    Rename "${RES}\web" "${NEW}\web"
    !insertmacro eachKept giveBack
    !insertmacro move "${OLD}\web" "${RES}\web"
  ${EndIf}
  ${If} ${FileExists} "${OLD}\app.asar"
    !insertmacro move "${OLD}\app.asar" "${RES}\app.asar"
  ${EndIf}
  SetErrorLevel 2
  Call start
SectionEnd
