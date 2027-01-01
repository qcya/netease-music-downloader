# 开发与验证

当前版本 3.2.4。右 Shift 和右上角叉号隐藏主窗口及其任务栏按钮，系统托盘保留打开和退出入口。音频始终由主播放器的 audio 元素持有。未播放且隐藏时不加载模型。后台启动提示关闭后，释放提示窗口的渲染器。

## 架构

- `desktop_overlay.js` 管理显隐、拖动、预设和布局持久化。`window_stack.js` 通过 Windows DeferWindowPos 同批更新前景和模糊层。标题区拖动和右下角缩放按下时读取原生窗口边界和物理鼠标位置。同屏移动只改位置，跨屏使用按下时的矩形平移后判断屏幕归属，避免缩放后的矩形反复切换 DPI。松开主键后不再采纳鼠标坐标。跨 DPI 边界时核对实际矩形，松手后统一提交布局。`app/restored-player.css` 负责内容排列。
- 主窗口和模糊层统一使用 `playerAlwaysOnTop`，未设置时为开启。置顶按钮与偏好设置通过 `panel:pin` 立即保存。失焦后先复查同屏全屏窗口。主窗口打开且开启置顶时，每 350 毫秒核对一次实际窗口层级。只在层级丢失或新切入桌面、全屏窗口时修复。若先收到最小化事件，最多等待 900 毫秒辨认桌面切换，按原位无激活恢复。主动隐藏或关闭时停用检查。桌面歌词在有文字且启用置顶时独立检查。
- `player_theme.js` 限制玻璃深浅的范围。渲染器实时预览，完成调整后独立保存，其他设置写入会保留这一项。
- `native_glass.js` 关闭系统外框；`native_blur.js` 与 `native/neutral_composition.cpp` 提供独立无染色模糊。圆角共用 `app/window-shape.js`，前景保持完整不透明。
- `app/panel.*`、`app/restored-player.*`、`app/netease-hub.js` 是主页、网易云歌单、设置和本地下载界面；`app/player-controls.js` 管理播放按钮和粉色音量进度。
- 底栏红心由 app/netease-hub.js 监听 music:state。仅在播放曲目编号或空闲状态变化时更新按钮，与列表共用本机喜欢集合及写入锁。主进程通过 local_likes.js 原子保存，空数组表示已主动清空。普通云歌单使用单独的账号接口。编号可由本地封面查询补全，不以曲名猜测。进度事件不触发网络请求。
- `app/floating-lyrics.*`、`app/word-lyrics.js` 按当前播放时间高亮字词，`floating_window.js` 隔离各次窗口加载。旧全屏模块只用于历史回归，不打进发行包。
- `lyric_alignment.js` 调度离线对齐；`lyric_model/align.py` 以实际音频对齐已有歌词。优先 YRC，失败保留原始歌词，不均分字数冒充识别。
- `netease_service.js`、`muonium_api_client.js` 和 `upstream/muonium/` 提供网易云调用。Node/JVM 共用 endpoints.json 白名单，账号凭据留在主进程。
- `portable_storage.js` 管理便携资料；下载和缓存目录可见，其余持久化资料位于 data、playlists。删除缓存不影响下载、账号及设置。

## 构建

需要 Node.js 22+、Python 3.12、JDK 25，以及 Visual Studio C++ 工具和含 C++/WinRT 的 Windows SDK。

```powershell
npm ci
py -3.12 -m pip install -r skill/requirements.txt -r skill/requirements-build.txt pytest
npm run check
npm test
py -3.12 -m pytest -q tests
npm run build:win
```

构建脚本生成后端和本机 DLL，下载固定修订与哈希的多语言模型，最终生成文件夹 ZIP。用户无需安装 Node、Python 或 Java。node_modules、backend、build、dist 和 .validation 均是可重新生成的本地输出，不提交到 Git。

## 验证

Electron 脚本使用独立资料目录和隐藏窗口。`verify_cloud_controls.js` 用模拟账号和下载队列验证播放栏与歌单双向更新、切歌时的延迟回执、窄窗口命中区域、头像、下载音质、切号和快速开关。`verify_lyric_reopen.js` 验证关闭时尚未完成的加载不会干扰新窗口。`verify_translation_captions.js` 验证整句与当前词。`verify_reference_package.js` 在解压包中使用本地测试音频与回环服务。运行 `scripts/create_lyric_test_audio.ps1` 后再测试可一并验证离线对齐。

启动 `node_modules/.bin/electron.cmd scripts/verify_corner_resize.js` 可验证真实窗口配对、混合 DPI 下的位移误差、重新打开、双击恢复和 Ctrl+K。测试仅替换指针采样来源，使用隐藏窗口和本地模拟歌单。额外的跨屏往返及松手用例适用于左侧 150%、右侧 100% 的相邻双屏。结果中的耗时包含等待与采样，不能用来推算显示帧率。上游 UI 参考与许可位于 `upstream/muonium/ui-reference/`，不打入运行包。

使用 `node_modules/.bin/electron.cmd scripts/verify_window_pin.js` 验证图钉与设置联动、窄窗口命中区、恢复后的左右拖动和鼠标回中。Windows 测试使用隐藏窗口、模拟焦点和最小化事件、受控指针与真实窗口边界。双屏附加用例在左侧 150%、右侧 100% 时检查跨屏、折返和每次松手保存。置顶调用与焦点保护由单元测试验证，实际游戏覆盖效果取决于显示模式。

在 Windows 运行 `node_modules/.bin/electron.cmd scripts/verify_locked_lyrics.js`，用隐藏窗口和测试文字验证短句、双行、解锁轻点、拖动中换行和重新锁定。检查真实区域裁剪、文本像素、禁止激活的样式和位置保存次数。Win+D 对桌面合成的实际影响需要另行核验。

用 `node_modules/.bin/electron.cmd scripts/verify_floating_drift.js` 在 Windows 隐藏窗口中模拟顶部吸附、切歌、载入提示、双行转单行、重新锁定和重开。逐屏检查物理窗口矩形、行中心、实际字形以及长句适配。每屏还会固定指针采样 120 次。窗口上下各有 32 个逻辑像素的透明边距，底部另有 12 个逻辑像素。修改边距时同步核对 `lyric_position.js` 预留的安全距离。
