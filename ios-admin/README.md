# Patrick Admin iOS

Aurora Blog / Patrick's Blog 后台的原生 iOS 壳。它不重写后台业务，而是用 `WKWebView` 复用现有 `/admin`，并提供：

- iOS 26 Liquid Glass 原生导航栏与 `UITabBar`（低版本自动使用系统材质）
- 仪表盘、文章、写作、媒体、设置五个常用入口
- 分类、博客前台、主题切换和退出登录菜单
- 登录 Cookie / localStorage 持久化
- 键盘弹出时自动调整 WebView 底部空间
- 仅允许同一博客域名在应用内导航，外链交给 Safari
- XcodeGen 工程配置与 GitHub Actions 模拟器构建

## 目录

```text
ios-admin/
├── App/
│   ├── AppDelegate.swift
│   ├── AdminChromeViewController.swift
│   └── Assets.xcassets/
├── project.yml
└── README.md
```

## 本地生成工程

在安装了 Xcode 26 和 XcodeGen 的 Mac 上：

```bash
cd ios-admin
brew install xcodegen
xcodegen generate
open PatrickAdmin.xcodeproj
```

当前云主机是 Linux，不能运行 Xcode 或 iOS Simulator；工程由 GitHub Actions 的 macOS runner 编译验证。

## 修改后台地址

默认加载：

```text
https://aurora-blog-6c2.pages.dev/admin?native=ios
```

如需切换域名，修改 `project.yml` 中的 `ADMIN_BASE_URL`，或在 Xcode Build Settings 中覆盖该变量。

## 路由桥

网页端识别 `?native=ios` 后会给根节点添加 `native-ios-app` 类，隐藏 Web 自带侧栏和顶栏，避免与原生导航重复；普通浏览器访问 `/admin` 时仍保留原后台布局。

`public/assets/admin.js` 会通过 `window.webkit.messageHandlers.patrickAdmin` 发送：

- `route`：当前 hash 路由，用于同步原生标题和 Tab 选中态
- `layout`：当前显示登录页还是后台外壳

原生端点击 Tab 时直接修改 `location.hash`，因此不会刷新整个后台。

## 真机安装 / IPA

当前 CI 只做无需签名的 iOS Simulator 构建，并上传 `.app` 压缩包。

真机 IPA 还需要：

1. Apple Developer Team ID
2. Bundle ID：`com.david1a21.patrick-admin`
3. 发布证书 `.p12` 与密码
4. 包含该 Bundle ID 和设备 UDID（或 App Store 分发描述文件）的 Provisioning Profile

这些信息不应写入代码。配置 GitHub Secrets 后，可在 `.github/workflows/ios-admin.yml` 中追加证书安装、`xcodebuild archive` 和 `exportArchive` 步骤。
