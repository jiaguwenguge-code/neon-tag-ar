# 《霓虹派对 AR》（NEON TAG AR）抖音小游戏适配与上线指南

本目录提供将 `dist/` 构建产物接入抖音小游戏（Douyin Mini Game）工程的配置模板与部署说明。项目内已通过 [`src/platform/adapter.ts`](../src/platform/adapter.ts) 抽象出统一的 `PlatformAdapter` 接口（`WebPlatformAdapter` / `DouyinPlatformAdapter`），以便 WebAR H5 与抖音小游戏共用同一套 Three.js 核心渲染与战斗逻辑。

---

## 1. 环境准备与构建产物封装

1. 在项目根目录执行生产构建：
   ```bash
   npm run build
   ```
   构建输出位于 `dist/`（已配置 `vite.config.ts` 的 `base: './'`，可直接支持相对路径资源加载）。
2. 打开 **抖音开发者工具**，新建或导入小游戏工程，将以下模板文件复制到小游戏工程根目录：
   - `douyin-minigame/game.json` -> `<minigame>/game.json`
   - `douyin-minigame/project.config.json` -> `<minigame>/project.config.json`（请将 `appid` 替换为你在抖音开放平台申请的真实 AppID）
3. 将 `dist/assets/`、`dist/index.html` 对应的 JS bundle 与静态贴图资源复制到小游戏目录，并在小游戏入口 `game.js` 中创建主画布与 WebGL 上下文，注入 `tt` 全局对象。
   > **提示**：抖音小游戏运行环境无完整 DOM，需配合官方适配器（`weapp-adapter` / `tt-adapter`）模拟 `document.createElement('canvas')`、`window.addEventListener`、`requestAnimationFrame` 与 `ResizeObserver` 兜底。

---

## 2. 接入 `DouyinPlatformAdapter`

[`src/platform/adapter.ts`](../src/platform/adapter.ts) 会在检测到 `globalThis.tt` 存在时由 `createPlatformAdapter()` 自动返回 `DouyinPlatformAdapter`。如需手动绑定或扩展联机层，可参考以下方式：

```ts
import { createPlatformAdapter, DouyinPlatformAdapter } from './platform/adapter';

const adapter = createPlatformAdapter();
await adapter.startCamera(null); // 内部调用 tt.createCamera({ devicePosition: 'back' })
const ok = await adapter.requestGyroPermission();
if (ok) {
  adapter.startGyro(({ alpha, beta, gamma }) => {
    // 驱动 AR 视角朝向融合
  });
}

// 联机 WebSocket（需在抖音后台配置 wss:// 域名白名单）
if (adapter instanceof DouyinPlatformAdapter) {
  const socket = adapter.connectSocket('wss://your-domain.example/ws');
  socket?.onOpen(() => console.log('WS connected'));
  socket?.onMessage((res) => console.log('WS msg', res.data));
}
```

### 已封装的 `tt.*` 能力映射

| 通用接口 | 抖音小游戏 API | 说明 |
| --- | --- | --- |
| `startCamera` / `stopCamera` | `tt.createCamera` | 调用后置摄像头作为 AR 实景背景 |
| `startGyro` / `stopGyro` | `tt.startGyroscope` / `tt.onGyroscopeChange` | 以 `interval: 'game'` 采样角速度并积分为朝向角 |
| `createFaceDetector` | `tt.createFaceDetector` | 端侧本地人脸/目标区域辅助检测 |
| `vibrate` | `tt.vibrateShort` | 根据射击/命中时长映射 `light` / `medium` / `heavy` |
| `setStorage` / `getStorage` | `tt.setStorageSync` / `tt.getStorageSync` | 本地持久化玩家设置与档案缓存 |
| `connectSocket` | `tt.connectSocket` | 房间联机与姿态同步 |

---

## 3. 服务器域名与 `wss://` 白名单配置

在 **抖音开放平台 -> 开发 -> 开发设置 -> 服务器域名** 中配置以下合法 HTTPS / WSS 域名（禁止使用 IP、`localhost` 或明文 `ws://`）：

- **request 合法域名**：`https://your-game-api.example.com`
- **socket 合法域名**：`wss://your-game-api.example.com`
- **downloadFile 合法域名**（如将 GLB 枪械模型/高清涂鸦贴图改为 CDN 加载）：`https://cdn.your-game.example.com`

本地开发联调阶段可在抖音开发者工具右上角 **详情 -> 本地设置** 中临时勾选「不校验合法域名」，**提审前必须关闭并完成真实证书部署**。

---

## 4. `tt.createFaceDetector` 与本地视觉限制说明

- **隐私红线**：本项目的 [`src/game/vision.ts`](../src/game/vision.ts) 在浏览器端使用 160x90 离屏 `<canvas>` 执行运动差分、边缘对比度与色度分离分析，**零摄像头画面上传服务器**；迁移到抖音端时请继续保持 100% 端侧推理原则。
- **`tt.createFaceDetector` 限制**：
  1. 仅支持真机（iOS / Android 抖音 App），开发者工具模拟器可能返回空或抛错，请务必做 `try/catch` 降级与 `demo` 模式回退。
  2. 高频调用 `detectFaces` 会显著增加发热与耗电，建议节流至 **8–12 Hz**，且仅在开火判定或准星稳定时触发。
  3. 需要配合 `tt.createCamera().onCameraFrame` 传入 `ArrayBuffer`，若机型不支持 `onCameraFrame`，应回退为陀螺仪方位角 + 触控拖拽瞄准方案。
  4. **禁止将人脸框/图像用于身份识别或云端留存**，仅作为端侧「射击命中置信度」辅助信号，且不得在界面中展示涉及他人隐私的人脸特征。

---

## 5. 抖音小游戏审核与安全合规建议

1. **视觉与措辞规范**：保持「街头潮流派对 / 霓虹涂鸦 / 彩弹激光标签」体育娱乐定位，**严禁**出现写实枪械暴力、血液、伤亡等表述；界面文案统一使用「标记（Tag）」「彩弹（Paint）」「能量护盾（Shield）」「能量弹射器（Blaster）」。
2. **光敏安全模式**：项目默认内置 `lowFlashMode`（低闪光/护眼模式），在闪光弹（Flashbang）触发时降低峰值不透明度并平滑衰减，建议在设置页保留醒目开关并在首次进入时提示安全游玩环境。
3. **户外/实景安全提示**：在启动 AR 相机前弹窗提醒玩家「请注意脚下障碍物、避免在马路/楼梯等危险区域游玩、勿将镜头长时间对准陌生人」。
4. **未成年人防沉迷与实名认证**：若接入正式付费（如精英通行证、内购），须按抖音开放平台要求接入抖音小游戏登录、实名认证、未成年人时长/消费限制以及虚拟物品概率公示（本项目补给箱概率表已在 UI 明确公示）。
5. **权限最小化**：`game.json` 仅声明 `scope.camera` 与可选的 `scope.userFuzzyLocation`，并在用户点击「开启 AR 实景」时按需请求权限；拒绝权限后必须仍可通过 3D 霓虹阁楼训练场完整体验全部 solo / 联机功能。
6. **分包与包体控制**：抖音小游戏主包建议控制在 **4 MB** 以内；若后续加入高精度 GLB 武器模型或 BGM，请放入分包或使用 HTTPS CDN 按需加载。
