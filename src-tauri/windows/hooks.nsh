!macro NSIS_HOOK_POSTINSTALL
  Push $0
  ClearErrors
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --migrate-game-mode-autostart' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    DetailPrint "Перенос автозапуска игрового режима будет повторён при следующем запуске с правами администратора."
  ${EndIf}
  ClearErrors
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    IfFileExists "$INSTDIR\${MAINBINARYNAME}.exe" 0 +2
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --cleanup-game-mode-autostart'
  ${EndIf}
!macroend
