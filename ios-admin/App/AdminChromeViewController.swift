import UIKit
import WebKit

enum AppConfig {
    static let adminURL: URL = {
        let raw = Bundle.main.object(forInfoDictionaryKey: "ADMIN_BASE_URL") as? String
            ?? "https://aurora-blog-6c2.pages.dev/admin"
        guard var components = URLComponents(string: raw) else {
            return URL(string: "https://aurora-blog-6c2.pages.dev/admin?native=ios")!
        }
        var items = components.queryItems ?? []
        if !items.contains(where: { $0.name == "native" }) {
            items.append(URLQueryItem(name: "native", value: "ios"))
        }
        components.queryItems = items
        return components.url
            ?? URL(string: "https://aurora-blog-6c2.pages.dev/admin?native=ios")!
    }()

    static var blogOrigin: URL? {
        guard var components = URLComponents(url: adminURL, resolvingAgainstBaseURL: false) else {
            return nil
        }
        components.path = "/"
        components.query = nil
        components.fragment = nil
        return components.url
    }
}

final class AdminChromeViewController: UIViewController {
    private enum Tab: Int, CaseIterable {
        case dashboard
        case posts
        case editor
        case media
        case settings

        var title: String {
            switch self {
            case .dashboard: return "仪表盘"
            case .posts: return "文章"
            case .editor: return "写作"
            case .media: return "媒体"
            case .settings: return "设置"
            }
        }

        var symbol: String {
            switch self {
            case .dashboard: return "square.grid.2x2"
            case .posts: return "doc.text"
            case .editor: return "square.and.pencil"
            case .media: return "photo"
            case .settings: return "gearshape"
            }
        }

        var hash: String {
            switch self {
            case .dashboard: return "#/dashboard"
            case .posts: return "#/posts"
            case .editor: return "#/editor/new"
            case .media: return "#/media"
            case .settings: return "#/settings"
            }
        }

        static func match(_ rawHash: String) -> Tab? {
            let route = rawHash
                .replacingOccurrences(of: "#/", with: "")
                .replacingOccurrences(of: "#", with: "")
                .lowercased()

            if route.hasPrefix("posts") { return .posts }
            if route.hasPrefix("editor") { return .editor }
            if route.hasPrefix("media") { return .media }
            if route.hasPrefix("settings") { return .settings }
            if route.hasPrefix("dashboard") || route.isEmpty { return .dashboard }
            return nil
        }
    }

    private var keyboardVisible = false
    private var lastTabInset: CGFloat = -1
    private var progressObservation: NSKeyValueObservation?

    private lazy var webView: WKWebView = {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.allowsInlineMediaPlayback = true

        let userContent = WKUserContentController()
        userContent.add(WeakScriptMessageHandler(delegate: self), name: "patrickAdmin")
        let nativeClassScript = WKUserScript(
            source: "document.documentElement.classList.add('native-ios-app');",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        userContent.addUserScript(nativeClassScript)
        configuration.userContentController = userContent

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.backgroundColor = .systemBackground
        webView.scrollView.backgroundColor = .systemBackground
        return webView
    }()

    private lazy var tabBar: UITabBar = {
        let bar = UITabBar()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.delegate = self

        let appearance = UITabBarAppearance()
        appearance.configureWithDefaultBackground()
        bar.standardAppearance = appearance
        bar.scrollEdgeAppearance = appearance

        let items = Tab.allCases.map {
            UITabBarItem(title: $0.title, image: UIImage(systemName: $0.symbol), tag: $0.rawValue)
        }
        bar.setItems(items, animated: false)
        bar.selectedItem = items.first
        return bar
    }()

    private lazy var progressView: UIProgressView = {
        let view = UIProgressView(progressViewStyle: .bar)
        view.translatesAutoresizingMaskIntoConstraints = false
        view.isHidden = true
        return view
    }()

    private var webBottomConstraint: NSLayoutConstraint?

    private lazy var statusGlass: UIVisualEffectView = {
        let effect: UIVisualEffect
        if #available(iOS 26.0, *) {
            let glass = UIGlassEffect()
            glass.isInteractive = false
            effect = glass
        } else {
            effect = UIBlurEffect(style: .systemMaterial)
        }

        let view = UIVisualEffectView(effect: effect)
        view.translatesAutoresizingMaskIntoConstraints = false
        view.layer.cornerRadius = 24
        view.clipsToBounds = true
        view.isHidden = true
        return view
    }()

    private lazy var spinner: UIActivityIndicatorView = {
        let view = UIActivityIndicatorView(style: .large)
        view.translatesAutoresizingMaskIntoConstraints = false
        view.startAnimating()
        return view
    }()

    private lazy var statusLabel: UILabel = {
        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.text = "正在连接 Patrick 管理后台…"
        label.font = .preferredFont(forTextStyle: .subheadline)
        label.textColor = .secondaryLabel
        label.textAlignment = .center
        label.numberOfLines = 0
        return label
    }()

    private lazy var retryButton: UIButton = {
        let button = UIButton(type: .system)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.setTitle("重新加载", for: .normal)
        button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        button.addTarget(self, action: #selector(reloadWeb), for: .touchUpInside)
        button.isHidden = true
        return button
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        setupNavigationItem()
        setupLayout()
        setupKeyboardObservers()
        setupProgressObservation()

        showLoading("正在连接 Patrick 管理后台…")
        webView.load(URLRequest(url: AppConfig.adminURL))
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        syncTabBarInset()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        progressObservation?.invalidate()
    }

    private func setupNavigationItem() {
        navigationItem.title = "Patrick 管理"
        navigationItem.rightBarButtonItems = [makeMoreButton(), makeRefreshButton()]
    }

    private func setupLayout() {
        view.addSubview(webView)
        view.addSubview(progressView)
        view.addSubview(tabBar)
        view.addSubview(statusGlass)

        let contentStack = UIStackView(arrangedSubviews: [spinner, statusLabel, retryButton])
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        contentStack.axis = .vertical
        contentStack.alignment = .center
        contentStack.spacing = 14
        statusGlass.contentView.addSubview(contentStack)

        webBottomConstraint = webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        webBottomConstraint?.isActive = true

        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            progressView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            progressView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            progressView.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            tabBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tabBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tabBar.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            statusGlass.centerXAnchor.constraint(equalTo: webView.centerXAnchor),
            statusGlass.centerYAnchor.constraint(equalTo: webView.centerYAnchor),
            statusGlass.leadingAnchor.constraint(greaterThanOrEqualTo: webView.leadingAnchor, constant: 28),
            statusGlass.trailingAnchor.constraint(lessThanOrEqualTo: webView.trailingAnchor, constant: -28),
            statusGlass.widthAnchor.constraint(lessThanOrEqualToConstant: 340),

            contentStack.topAnchor.constraint(equalTo: statusGlass.contentView.topAnchor, constant: 26),
            contentStack.bottomAnchor.constraint(equalTo: statusGlass.contentView.bottomAnchor, constant: -24),
            contentStack.leadingAnchor.constraint(equalTo: statusGlass.contentView.leadingAnchor, constant: 24),
            contentStack.trailingAnchor.constraint(equalTo: statusGlass.contentView.trailingAnchor, constant: -24)
        ])
    }

    private func setupKeyboardObservers() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(keyboardWillChangeFrame(_:)),
            name: UIResponder.keyboardWillChangeFrameNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(keyboardWillHide(_:)),
            name: UIResponder.keyboardWillHideNotification,
            object: nil
        )
    }

    private func setupProgressObservation() {
        progressObservation = webView.observe(\.estimatedProgress, options: [.new]) { [weak self] _, _ in
            guard let self else { return }
            let progress = Float(self.webView.estimatedProgress)
            self.progressView.setProgress(progress, animated: true)
            self.progressView.isHidden = progress >= 1
        }
    }

    private func makeRefreshButton() -> UIBarButtonItem {
        UIBarButtonItem(
            image: UIImage(systemName: "arrow.clockwise"),
            style: .plain,
            target: self,
            action: #selector(reloadWeb)
        )
    }

    private func makeMoreButton() -> UIBarButtonItem {
        let categories = UIAction(
            title: "分类管理",
            image: UIImage(systemName: "folder")
        ) { [weak self] _ in
            self?.navigate(hash: "#/categories")
        }

        let openBlog = UIAction(
            title: "查看博客",
            image: UIImage(systemName: "safari")
        ) { _ in
            guard let url = AppConfig.blogOrigin else { return }
            UIApplication.shared.open(url)
        }

        let toggleTheme = UIAction(
            title: "切换深浅色",
            image: UIImage(systemName: "circle.lefthalf.filled")
        ) { [weak self] _ in
            self?.clickWeb(element: "[data-action='toggle-theme']")
        }

        let logout = UIAction(
            title: "退出登录",
            image: UIImage(systemName: "rectangle.portrait.and.arrow.right"),
            attributes: .destructive
        ) { [weak self] _ in
            self?.clickWeb(element: "[data-action='logout']")
        }

        let menu = UIMenu(title: "", children: [categories, openBlog, toggleTheme, logout])
        return UIBarButtonItem(image: UIImage(systemName: "ellipsis.circle"), menu: menu)
    }

    @objc private func reloadWeb() {
        if webView.url != nil {
            webView.reload()
        } else {
            webView.load(URLRequest(url: AppConfig.adminURL))
        }
    }

    @objc private func keyboardWillChangeFrame(_ notification: Notification) {
        guard let frameValue = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue else {
            return
        }
        keyboardVisible = true
        let keyboardFrame = frameValue.cgRectValue
        let height = max(0, view.bounds.maxY - keyboardFrame.origin.y)
        webBottomConstraint?.constant = -height
        UIView.animate(withDuration: 0.22, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
            self.view.layoutIfNeeded()
        }
    }

    @objc private func keyboardWillHide(_ notification: Notification) {
        keyboardVisible = false
        webBottomConstraint?.constant = 0
        UIView.animate(withDuration: 0.22, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
            self.view.layoutIfNeeded()
        }
    }

    private func syncTabBarInset() {
        let inset = tabBar.isHidden ? 0 : tabBar.frame.height
        guard abs(inset - lastTabInset) > 0.5 else { return }
        lastTabInset = inset
        webView.scrollView.verticalScrollIndicatorInsets.bottom = inset
        let script = """
        document.documentElement.style.setProperty('--native-tab-bar-height', '\(inset)px');
        """
        webView.evaluateJavaScript(script)
    }

    private func navigate(hash: String) {
        let script = """
        if (location.hash !== \(jsonString(hash))) {
            location.hash = \(jsonString(hash));
        }
        """
        webView.evaluateJavaScript(script)
    }

    private func clickWeb(element selector: String) {
        let script = """
        document.querySelector(\(jsonString(selector)))?.click();
        """
        webView.evaluateJavaScript(script)
    }

    private func jsonString(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [value]),
              let array = String(data: data, encoding: .utf8),
              let first = array.firstIndex(of: "["),
              let last = array.lastIndex(of: "]") else {
            return "\"\""
        }
        return String(array[array.index(after: first)..<last])
    }

    private func updateChrome(hash: String, shell: Bool, theme: String?) {
        if let theme, !theme.isEmpty {
            applyTheme(theme)
        }

        tabBar.isHidden = !shell
        navigationItem.title = shell ? title(for: hash) : "Patrick 管理"
        navigationItem.rightBarButtonItems = shell
            ? [makeMoreButton(), makeRefreshButton()]
            : [makeRefreshButton()]

        if shell {
            if let tab = Tab.match(hash) {
                tabBar.selectedItem = tabBar.items?[tab.rawValue]
            } else {
                tabBar.selectedItem = nil
            }
        }

        view.setNeedsLayout()
        UIView.animate(withDuration: 0.2) {
            self.view.layoutIfNeeded()
        }
    }

    private func applyTheme(_ theme: String) {
        let isDark = theme == "dark"
        let style: UIUserInterfaceStyle = isDark ? .dark : .light
        overrideUserInterfaceStyle = style
        navigationController?.overrideUserInterfaceStyle = style

        let background = isDark
            ? UIColor(red: 8/255, green: 11/255, blue: 22/255, alpha: 1)
            : UIColor(red: 244/255, green: 245/255, blue: 251/255, alpha: 1)
        view.backgroundColor = background
        webView.backgroundColor = background
        webView.scrollView.backgroundColor = background
    }

    private func title(for hash: String) -> String {
        let route = hash
            .replacingOccurrences(of: "#/", with: "")
            .replacingOccurrences(of: "#", with: "")
            .split(separator: "/")
            .first
            .map(String.init) ?? "dashboard"

        switch route {
        case "posts": return "文章管理"
        case "editor": return "写作编辑器"
        case "categories": return "分类管理"
        case "media": return "媒体库"
        case "settings": return "站点设置"
        default: return "仪表盘"
        }
    }

    private func showLoading(_ text: String) {
        statusLabel.text = text
        spinner.isHidden = false
        retryButton.isHidden = true
        statusGlass.isHidden = false
    }

    private func showError(_ text: String) {
        statusLabel.text = text
        spinner.isHidden = true
        retryButton.isHidden = false
        statusGlass.isHidden = false
    }

    private func hideStatus() {
        statusGlass.isHidden = true
    }
}

extension AdminChromeViewController: UITabBarDelegate {
    func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        guard let tab = Tab(rawValue: item.tag) else { return }
        navigate(hash: tab.hash)
    }
}

extension AdminChromeViewController: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }

        if url.scheme == "about" {
            decisionHandler(.allow)
            return
        }

        let sameHost = url.host == AppConfig.adminURL.host
        if sameHost && ["http", "https"].contains(url.scheme) {
            decisionHandler(.allow)
            return
        }

        if navigationAction.navigationType == .linkActivated || navigationAction.targetFrame == nil {
            if UIApplication.shared.canOpenURL(url) {
                UIApplication.shared.open(url)
            }
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        progressView.isHidden = false
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        progressView.isHidden = true
        hideStatus()
        syncTabBarInset()
        webView.evaluateJavaScript("""
        JSON.stringify({
          hash: location.hash,
          theme: document.documentElement.dataset.theme || '',
          shell: Boolean(document.querySelector('.shell'))
        })
        """) { [weak self] result, _ in
            guard let self,
                  let json = result as? String,
                  let data = json.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return
            }
            self.updateChrome(
                hash: object["hash"] as? String ?? "",
                shell: object["shell"] as? Bool ?? false,
                theme: object["theme"] as? String
            )
        }
    }

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        let nsError = error as NSError
        if nsError.code == NSURLErrorCancelled { return }
        showError("后台暂时无法连接。请检查网络或 Cloudflare 部署后重试。\n\(error.localizedDescription)")
    }

    func webView(
        _ webView: WKWebView,
        didFail navigation: WKNavigation!,
        withError error: Error
    ) {
        let nsError = error as NSError
        if nsError.code == NSURLErrorCancelled { return }
        showError("页面加载失败，可点击重新加载。\n\(error.localizedDescription)")
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url, UIApplication.shared.canOpenURL(url) {
            UIApplication.shared.open(url)
        }
        return nil
    }
}

extension AdminChromeViewController: WKScriptMessageHandler {
    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == "patrickAdmin",
              let body = message.body as? [String: Any] else {
            return
        }

        updateChrome(
            hash: body["hash"] as? String ?? "",
            shell: body["shell"] as? Bool ?? false,
            theme: body["theme"] as? String
        )
    }
}

private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var delegate: WKScriptMessageHandler?

    init(delegate: WKScriptMessageHandler) {
        self.delegate = delegate
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        delegate?.userContentController(userContentController, didReceive: message)
    }
}
