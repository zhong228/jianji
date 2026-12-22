!macro preInit
  ; force ASCII install location to avoid Chinese path corruption
  SetRegView 64
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES64\jianji"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES64\jianji"
  SetRegView 32
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES\jianji"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES\jianji"
!macroend

!macro customInstall
  ; NSIS writes a broken UninstallString when the app name is Chinese.
  ; Rewrite it with the real $INSTDIR (ASCII path) so future upgrades work.
  SetRegView 64
  WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "UninstallString" '"$INSTDIR\Uninstall 简记.exe" /currentuser'
  WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${INSTALL_REGISTRY_KEY}" "UninstallString" '"$INSTDIR\Uninstall 简记.exe"'
  WriteRegStr HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation" "$INSTDIR"
  SetRegView 32
  WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "UninstallString" '"$INSTDIR\Uninstall 简记.exe" /currentuser'
  WriteRegStr HKLM "${INSTALL_REGISTRY_KEY}" "UninstallString" '"$INSTDIR\Uninstall 简记.exe"'
!macroend
