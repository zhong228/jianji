# Reports which Windows Hello unlock methods this machine supports.
# Uses the WinRT UserConsentVerifier plus the biometric enrollment registry.
$ErrorActionPreference = 'Stop'
try {
  $verifier = [Windows.Security.Credentials.UI.UserConsentVerifier,Windows.Security.Credentials.UI,ContentType=WindowsRuntime]
  $availability = [Windows.Security.Credentials.UI.UserConsentVerifierAvailability,Windows.Security.Credentials.UI,ContentType=WindowsRuntime]

  Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]

  $op = $verifier::CheckAvailabilityAsync()
  $task = $asTask.MakeGenericMethod($availability).Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  $result = $task.Result

  $state = switch ($result.ToString()) {
    'Available' { 'available' }
    'DeviceNotPresent' { 'no-device' }
    'NotConfiguredForUser' { 'not-configured' }
    'DisabledByPolicy' { 'disabled' }
    'DeviceBusy' { 'busy' }
    default { 'unknown' }
  }

  # Read the enrolled biometric factors for the current user.
  # EnrolledFactors is a bit field: 1 = face, 2 = iris, 4 = voice, 8 = fingerprint.
  $methods = @()
  try {
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $key = "HKLM:/SOFTWARE/Microsoft/Windows/CurrentVersion/WinBio/AccountInfo/$sid"
    if (Test-Path $key) {
      $info = Get-ItemProperty $key -ErrorAction SilentlyContinue
      $flags = 0
      if ($info -and $null -ne $info.EnrolledFactors) { $flags = [int]$info.EnrolledFactors }
      if (($flags -band 8) -ne 0) { $methods += 'fingerprint' }
      if (($flags -band 1) -ne 0) { $methods += 'face' }
      if (($flags -band 2) -ne 0) { $methods += 'iris' }
    }
    # A fingerprint sensor is also detectable from the sensor registry.
    if ($methods.Count -eq 0) {
      $sensorKey = 'HKLM:/SOFTWARE/Microsoft/Windows/CurrentVersion/WinBio/SensorInfo'
      if (Test-Path $sensorKey) {
        $hasSensor = @(Get-ChildItem $sensorKey -ErrorAction SilentlyContinue).Count -gt 0
        if ($hasSensor) { $methods += 'fingerprint' }
      }
    }
  } catch { }

  # A PIN is always part of Windows Hello once the user has set one up.
  if ($methods.Count -eq 0 -and $state -eq 'available') { $methods += 'pin' }

  [pscustomobject]@{
    ok = $true
    state = $state
    methods = ($methods -join ',')
    message = $result.ToString()
  } | ConvertTo-Json -Compress
} catch {
  [pscustomobject]@{
    ok = $false
    state = 'error'
    methods = ''
    message = $_.Exception.Message
  } | ConvertTo-Json -Compress
}
