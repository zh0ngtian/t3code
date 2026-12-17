Pod::Spec.new do |s|
  s.name           = 'T3AppUpdateSettings'
  s.version        = '1.0.0'
  s.summary        = 'Local iOS preferences for Expo Updates.'
  s.author         = 'T3 Tools'
  s.homepage       = 'https://t3tools.com'
  s.platforms      = { :ios => '18.0' }
  s.source         = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '*.swift'
  s.resource_bundles = { 'T3AppUpdateSettingsPrivacy' => ['PrivacyInfo.xcprivacy'] }
end
