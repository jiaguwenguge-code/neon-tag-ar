# 《霓虹派对 AR》（NEON TAG AR）

街头霓虹涂鸦风 WebAR 激光 / 彩弹枪战派对游戏，面向 Web 与抖音小游戏双端适配（共享核心逻辑 + 平台适配层）。

- **线上公网试玩**：https://neon-tag-ar.cloud.run （备用：https://neon-tag-ar-196215044444.asia-east1.run.app ）
- **代码仓库**：https://github.com/jiaguwenguge-code/neon-tag-ar

## 核心特性

- **单人闯关（Solo）**：1–100+ 波次递进，第 2 波起双机编队，每 5 波登场 1 位随机洗牌 Boss（共 11 位独特 Boss 与 3 类无人机）。
- **多人实时联机（FFA / Teams）**：4 位易读字母房间码，支持 **4 人自由混战** 与 **3v3 阵营对抗**，内置智能 AI 机器人补位与房主迁移。
- **军械库与 5 槽通用改装台**：23 把发射器（手枪 / 冲锋 / 步枪 / 霰弹 / 重炮）、20 款 5 槽通用配件（瞄具 / 发射口 / 握把 / 激光 / 电池）、6 款涂装、3 张击杀名片，支持 **3D 旋转展示台**。
- **双弹道模式**：一键切换 **霓虹彩弹（Paintball）** 与 **电光激光（Laser）**。
- **4 种战术道具**：闪光彩弹（含投掷者致盲，遵循低闪光护眼设置）、爆彩手雷（AoE 溅射）、霓虹烟雾、冰冷急冻（热量清零）。
- **端侧视觉识别与安全设计**：100% 本地 `160×90` 离屏画布轮廓检测（视频画面绝不上传），内置 18+ 安全须知与低闪光护眼模式。
- **补给箱与赛季通行证**：4 档透明概率补给箱、7 级段位晋升（Lv.1–Lv.50）、15 级第 1 赛季通行证。
- **服务端权威安全**：武器伤害 / 射速 / 过热、道具扣减、单活跃单人局会话与波次顺次校验（`checkpoint-solo`）、多人结算快照均在后端原子事务完成。

## 本地开发

```bash
# 安装依赖（推荐 bun 或 npm）
npm install

# 启动前端开发服务器（代理 /api 与 /ws 到 8080）
npm run dev

# 构建前端并启动权威后端服务
npm run build
npm start
```

> 说明：生产构建时前端依赖（`three`、`firebase` 等）由 Vite 打包进 `dist/`，服务端运行时仅依赖 `express`、`firebase-admin` 和 `ws`。

## 抖音小游戏双端适配

详见 [`douyin-minigame/DOUYIN_DEPLOY.md`](douyin-minigame/DOUYIN_DEPLOY.md)。核心适配层位于 `src/platform/adapter.ts`（`WebPlatformAdapter` 与 `DouyinPlatformAdapter`）。

## 目录结构

```text
├── public/assets/           # 10 张游戏视觉资产 PNG（英雄主视觉、徽标、涂装、贴花、名片、补给箱等）
├── src/
│   ├── data/                # 武器/配件/涂装/名片/Boss/波次/补给箱/通行证/资产配置
│   ├── game/                # Three.js 3D AR 引擎、端侧视觉识别、Web Audio 音效引擎
│   ├── platform/            # Web / 抖音小游戏平台适配层
│   ├── services/            # Firebase 客户端与 WebSocket 联机客户端
│   ├── styles/              # 街头霓虹涂鸦风 CSS 设计系统
│   ├── types/               # TypeScript 全局类型定义
│   ├── ui/                  # 视图渲染模块（大厅/改装台/补给箱/通行证/战斗 HUD/结算）
│   └── main.ts              # 主控制器
├── douyin-minigame/         # 抖音小游戏配置与导出说明
├── server.mjs               # Express + 20Hz WebSocket 权威后端 + Admin SDK 事务结算
├── firestore.rules          # Firestore 安全规则
├── firebase-blueprint.json  # Firestore 数据模型蓝图
└── firebase-applet-config.json
```
