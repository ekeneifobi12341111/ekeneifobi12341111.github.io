# DIA / TTS INDEX 10K — 模块化零构建 ESM 工程

原生 ES Modules + 模块化 CSS 架构，零打包步骤即可直接部署到 GitHub Pages（`https://ekeneifobi12341111.github.io/`），同时保持极高可维护性与可扩展性。

## 目录结构

```text
├── index.html                  # 极简语义化入口
├── styles/
│   ├── tokens.css              # 明暗主题令牌
│   ├── layout.css              # 顶栏、筛选条与移动端安全区适配
│   ├── deck.css                # Tinder 全手势划卡样式
│   ├── grid.css                # DIA 扁平长条虚拟网格与星团样式
│   └── drawer.css              # 详情抽屉与 FFT 舞台样式
├── js/
│   ├── main.js                 # 应用引导与全局事件总装
│   ├── state/appStore.js       # 单一状态源与毫秒级筛选管线
│   ├── data/
│   │   ├── clusters.js         # 题材/声线/博主来源词典
│   │   ├── mockGenerator.js    # 10,000 条 Mock 与 3 张 Uint16Array 邻接表
│   │   └── audioStore.js       # 真实数据适配（catalog.json / *.bin / Range / WASM）
│   ├── audio/
│   │   ├── audioEngine.js      # Web Audio 单例（LRU 50 + 20ms 防爆音 + FFT）
│   │   └── wavExporter.js      # 24kHz/48kHz 单声道 WAV 编码器
│   ├── sync/starSync.js        # 多客户端同步（乐观更新 + BroadcastChannel + SSE/Delta）
│   ├── views/
│   │   ├── swipeDeck.js        # Tinder 全手势划卡 + 默认连播 + Rewind 撤回
│   │   ├── virtualGrid.js      # 零 GC DOM 复用池虚拟网格 + 悬停 450ms 试听
│   │   ├── clusterOverlay.js   # 胡克定律弹簧物理 Top-16 聚拢星团
│   │   └── detailDrawer.js     # 详情抽屉与 60fps FFT 舞台
│   └── utils/dom.js            # Toast、剪贴板、下载与 SVG 图标
└── server/
    └── star_sync_example.mjs   # 零依赖 Node.js 多客户端 REST + SSE 参考后端
```

## 本地启动

```bash
# 任意静态服务器即可（原生 ESM 需要 HTTP 协议）
npx serve -l 5173 .
# 或
python3 -m http.server 5173

# 可选：启动多客户端星标同步参考服务端
node server/star_sync_example.mjs
```
