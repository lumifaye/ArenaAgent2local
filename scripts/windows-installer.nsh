!include LogicLib.nsh

!ifndef BUILD_UNINSTALLER
Function StageOpenAiRuntime
  ClearErrors
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\openai-runtime-install.ps1" -StageOnly -StageDirectory "$PLUGINSDIR\openai-tunnel-runtime"' $0
  ${If} ${Errors}
    StrCpy $0 1
  ${EndIf}
FunctionEnd
!endif

!macro customInit
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=openai-runtime-install.ps1 "${PROJECT_DIR}\scripts\install-openai-tunnel-runtime.ps1"
  ${If} ${Silent}
    ${If} $hasPerMachineInstallation == "1"
      ${If} ${UAC_IsInnerInstance}
      ${OrIf} ${UAC_IsAdmin}
        Call StageOpenAiRuntime
        ${If} $0 != 0
          MessageBox MB_ICONSTOP|MB_OK "Arena Local Setup could not download or verify the pinned OpenAI tunnel runtime from GitHub. Check internet access to GitHub and its release assets, then run Setup again. No application files have been installed or replaced."
          SetErrorLevel 1
          Abort
        ${EndIf}
      ${EndIf}
    ${Else}
      Call StageOpenAiRuntime
      ${If} $0 != 0
        MessageBox MB_ICONSTOP|MB_OK "Arena Local Setup could not download or verify the pinned OpenAI tunnel runtime from GitHub. Check internet access to GitHub and its release assets, then run Setup again. No application files have been installed or replaced."
        SetErrorLevel 1
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  !insertmacro MUI_PAGE_INIT
  PageEx custom
    PageCallbacks OpenAiRuntimePageCreate OpenAiRuntimePageLeave
    Caption " "
  PageExEnd

  Function OpenAiRuntimePageCreate
    !insertmacro MUI_HEADER_TEXT "OpenAI Secure MCP Tunnel runtime" "Internet access is required to finish setup"
    nsDialogs::Create 1018
    Pop $1
    ${If} $1 == error
      Call StageOpenAiRuntime
      ${If} $0 != 0
        MessageBox MB_ICONSTOP|MB_OK "Arena Local Setup could not download or verify the pinned OpenAI tunnel runtime from GitHub. Check internet access to GitHub and its release assets, then retry. No application files have been installed or replaced."
        SetErrorLevel 1
        Quit
      ${EndIf}
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0u 0u 300u 90u "Setup must download the pinned OpenAI tunnel-client v0.0.21 from GitHub before installing Arena Local. Keep this computer online. If download or verification fails, setup stops before replacing the current installation."
    Pop $1
    nsDialogs::Show
  FunctionEnd

  Function OpenAiRuntimePageLeave
    Call StageOpenAiRuntime
    ${If} $0 != 0
      MessageBox MB_ICONSTOP|MB_OK "Arena Local Setup could not download or verify the pinned OpenAI tunnel runtime from GitHub. Check internet access to GitHub and its release assets, then retry. No application files have been installed or replaced."
      Abort
    ${EndIf}
  FunctionEnd
!macroend

!macro customInstall
  DetailPrint "Installing the verified OpenAI Secure MCP Tunnel runtime..."
  ClearErrors
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\openai-runtime-install.ps1" -InstallStaged -StageDirectory "$PLUGINSDIR\openai-tunnel-runtime" -RuntimeDirectory "$INSTDIR\resources\openai-tunnel-runtime"' $0
  ${If} ${Errors}
    StrCpy $0 1
  ${EndIf}
  ${If} $0 != 0
    MessageBox MB_ICONSTOP|MB_OK "Arena Local Setup downloaded and verified the OpenAI tunnel runtime but could not install it in the application folder. The runtime files were cleaned up. Run Setup again or choose a writable installation folder."
    SetErrorLevel 1
    Abort
  ${EndIf}
!macroend
