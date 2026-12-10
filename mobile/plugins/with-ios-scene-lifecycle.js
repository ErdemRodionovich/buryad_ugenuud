const { withAppDelegate } = require('@expo/config-plugins')

const sceneDelegate = `
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
      let appDelegate = UIApplication.shared.delegate as? AppDelegate,
      let factory = appDelegate.reactNativeFactory
    else {
      fatalError("Could not initialize the React Native window for this scene.")
    }

    let window = UIWindow(windowScene: windowScene)
    self.window = window
    appDelegate.window = window
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: appDelegate.launchOptions)

    for context in connectionOptions.urlContexts {
      _ = appDelegate.application(
        UIApplication.shared,
        open: context.url,
        options: applicationOpenURLOptions(from: context.options))
    }

    for userActivity in connectionOptions.userActivities {
      _ = appDelegate.application(
        UIApplication.shared,
        continue: userActivity,
        restorationHandler: { _ in })
    }
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    appDelegate?.applicationDidBecomeActive(UIApplication.shared)
  }

  func sceneWillResignActive(_ scene: UIScene) {
    appDelegate?.applicationWillResignActive(UIApplication.shared)
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    appDelegate?.applicationWillEnterForeground(UIApplication.shared)
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    appDelegate?.applicationDidEnterBackground(UIApplication.shared)
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let appDelegate else { return }
    for context in URLContexts {
      _ = appDelegate.application(
        UIApplication.shared,
        open: context.url,
        options: applicationOpenURLOptions(from: context.options))
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = appDelegate?.application(
      UIApplication.shared,
      continue: userActivity,
      restorationHandler: { _ in })
  }

  private func applicationOpenURLOptions(
    from sceneOptions: UIScene.OpenURLOptions
  ) -> [UIApplication.OpenURLOptionsKey: Any] {
    var options: [UIApplication.OpenURLOptionsKey: Any] = [
      .openInPlace: sceneOptions.openInPlace
    ]
    if let sourceApplication = sceneOptions.sourceApplication {
      options[.sourceApplication] = sourceApplication
    }
    if let annotation = sceneOptions.annotation {
      options[.annotation] = annotation
    }
    return options
  }

  private var appDelegate: AppDelegate? {
    UIApplication.shared.delegate as? AppDelegate
  }
}
`

function replaceOnce(contents, original, replacement, description) {
  if (contents.includes(replacement)) return contents
  if (!contents.includes(original)) {
    throw new Error(`Could not apply iOS scene lifecycle: expected ${description}.`)
  }
  return contents.replace(original, replacement)
}

function withIosSceneLifecycle(config) {
  return withAppDelegate(config, (modConfig) => {
    let contents = modConfig.modResults.contents

    if (!contents.includes('class AppDelegate: ExpoAppDelegate')) {
      throw new Error('Could not apply iOS scene lifecycle: expected the Expo app delegate.')
    }

    const launchBlock = `#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif`

    contents = replaceOnce(
      contents,
      launchBlock,
      '    self.launchOptions = launchOptions',
      'the React Native window startup block'
    )

    contents = replaceOnce(
      contents,
      '  var reactNativeFactory: RCTReactNativeFactory?\n',
      '  var reactNativeFactory: RCTReactNativeFactory?\n  var launchOptions: [UIApplication.LaunchOptionsKey: Any]?\n',
      'the React Native factory property'
    )

    const sceneDelegatePattern =
      /class SceneDelegate: UIResponder, UIWindowSceneDelegate \{[\s\S]*?(?=\nclass ReactNativeDelegate:)/
    if (sceneDelegatePattern.test(contents)) {
      contents = contents.replace(sceneDelegatePattern, sceneDelegate.trim())
    } else {
      contents = replaceOnce(
        contents,
        '\nclass ReactNativeDelegate:',
        `\n${sceneDelegate}\nclass ReactNativeDelegate:`,
        'the React Native delegate declaration'
      )
    }

    modConfig.modResults.contents = contents
    return modConfig
  })
}

module.exports = withIosSceneLifecycle
