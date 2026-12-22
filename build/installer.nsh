!macro preInit
  ; 强制使用纯 ASCII 安装目录，避免中文产品名导致 NSIS 路径拼接错误
  ; 默认值：C:/Program Files\jianji（x64）
  ${If} $INSTDIR == ""
    ${if} ${RunningX64}
      SetRegView 64
      WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES64\jianji"
      WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES64\jianji"
      SetRegView 32
    ${else}
      WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES\jianji"
      WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES\jianji"
    ${endIf}
  ${EndIf}
!macroend

!macro customInstall
  ; 重装时确保桌面/开始菜单快捷方式指向真实安装目录（修正中文路径残留）
  SetOutPath "$INSTDIR"
!macroend
