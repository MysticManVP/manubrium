; Included by electron-builder in the installer and the uninstaller.
;
; The standard uninstaller, which also runs during every update, deletes the whole install folder with everything
; in it. That folder can hold the user's downloads, so only the app's own files are removed here.

!include LogicLib.nsh

!macro customRemoveFiles
  SetOutPath $TEMP
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\resources"
  Delete "$INSTDIR\*.dll"
  Delete "$INSTDIR\*.pak"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\uninstallerIcon.ico"
  Delete "$INSTDIR\${PRODUCT_FILENAME}.exe"
  Delete "$INSTDIR\Uninstall ${PRODUCT_FILENAME}.exe"
  ; without /r: goes only when nothing else is left in it
  RMDir "$INSTDIR"
!macroend

; Marks an install whose uninstaller keeps other files (removed with the resources folder).
!macro customInstall
  FileOpen $0 "$INSTDIR\resources\keeps-other-files" w
  FileClose $0
!macroend

; Up to 0.2.1 the old uninstaller runs during the update and would delete downloads kept in the install folder.
; FOUND becomes the first folder in DIR that isn't the app's, or "".
!macro findOtherFolder DIR FOUND
  StrCpy ${FOUND} ""
  ${If} "${DIR}" != ""
  ${AndIfNot} ${FileExists} "${DIR}\resources\keeps-other-files"
    FindFirst $R8 $R9 "${DIR}\*.*"
    ${DoWhile} $R9 != ""
      ${If} $R9 != "."
      ${AndIf} $R9 != ".."
      ${AndIf} $R9 != "locales"
      ${AndIf} $R9 != "resources"
      ${AndIf} ${FileExists} "${DIR}\$R9\*.*"
        StrCpy ${FOUND} $R9
        ${ExitDo}
      ${EndIf}
      FindNext $R8 $R9
    ${Loop}
    FindClose $R8
  ${EndIf}
!macroend

!macro stopIfOtherFolder ROOT
  ReadRegStr $R6 ${ROOT} "${INSTALL_REGISTRY_KEY}" InstallLocation
  !insertmacro findOtherFolder "$R6" $R7
  ${If} $R7 != ""
    MessageBox MB_OK|MB_ICONEXCLAMATION "Manubrium's program folder also holds other files, such as $\"$R7$\". The version you have now would delete them during this update.$\r$\n$\r$\nMove them out of $R6 first, then run this installer again. Nothing has been changed." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!macro customInit
  !insertmacro stopIfOtherFolder HKCU
  !insertmacro stopIfOtherFolder HKLM
!macroend
