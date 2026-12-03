; Register an Open With candidate without changing the user's current default.
!macro registerKonaiExt EXT
  WriteRegNone SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "Konai.Document"
!macroend
!macro forgetKonaiExt EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "Konai.Document"
!macroend
!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\Konai.Document" "" "Konai document"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Konai.Document\DefaultIcon" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr SHELL_CONTEXT "Software\Classes\Konai.Document\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  !insertmacro registerKonaiExt "md"
  !insertmacro registerKonaiExt "markdown"
  !insertmacro registerKonaiExt "mdown"
  !insertmacro registerKonaiExt "mkd"
  !insertmacro registerKonaiExt "mmd"
  !insertmacro registerKonaiExt "text"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x0000, p 0, p 0)'
!macroend
!macro customUnInstall
  !insertmacro forgetKonaiExt "md"
  !insertmacro forgetKonaiExt "markdown"
  !insertmacro forgetKonaiExt "mdown"
  !insertmacro forgetKonaiExt "mkd"
  !insertmacro forgetKonaiExt "mmd"
  !insertmacro forgetKonaiExt "text"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Konai.Document"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x0000, p 0, p 0)'
!macroend
