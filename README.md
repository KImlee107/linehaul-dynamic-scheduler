# 干线集装网络动态运力调度与决策系统 V1.0

**Dynamic Linehaul Container Network Fleet Scheduling & Decision System**

> ### 在线直接打开体验（免安装、免费永久可用）
> **https://kimlee107.github.io/linehaul-dynamic-scheduler/**
>
> 点开即可在浏览器里自由搭线路、拖拽改距离、调货车载重并秒级求解省钱与减碳方案。如在本地运行 `start_app.bat`，系统会自动无缝切换为 **Python HiGHS 科研级求解器**与 **0.00 元独立审计引擎**。

---

## 核心亮点

1. **Figma / Apple Maps 式沉浸画布工作台**：打开不再是密密麻麻的表单墙，而是干净舒展的点阵大画布，默认预置「**1 中心 · 6 站点**」示范活沙盘。左边一条细悬浮工具栏，右侧仅在选中站点/中心时弹出轻量属性卡。
2. **自由加中心、加站点与精确公里数微调**：
   - 点击「加中心 / 加站点」再点画布任意位置即可新建线路；
   - 拖动站点实时计算公里数，**直接点击连线上的 `85 km` 胶囊**或用右侧属性卡即可手敲精确距离；
   - 支持自定义站点名称、早晚班日均笼量、大促高峰倍率、发车频次，以及**同中心站点间串点距离微调**。
3. **4 步聚光灯新手指引（随时一键重播）**：首次打开自动弹出 4 步交互式指引，手把手带新用户 30 秒学会「拖站点改距离 → 加线路 → 调车型时效 → 一键求解」；顶部「? 新手指引」在任何页面或结果模式下点一下即可自动回到编辑态重新播放。
4. **物理载重 × 容积双约束与实时装载仿真**：在「车型时效」抽屉中自定义大小车型名称、额定载重（吨）、车厢容积（笼）、单笼平均货重（kg）、卸货时长与百公里油耗，实时动态判定 **「泡货 · 体积受限」** 或 **「重货 · 载重受限」**。
5. **24 小时昼夜配送时效（SLA）与动态跑车仿真**：
   - 支持**大小车差异化车速**（大车默认 `65 km/h` / 小车默认 `80 km/h`）、**白班 `06:00` / 夜班 `18:00` 发车**、**昼夜路况拥堵系数**（白班 `1.00×` / 夜班晚高峰 `0.85×`）、全局与单站最晚送达截点、返场门禁及超时罚金；
   - 采用**混合时效策略**：硬性禁止违约串点 + 自动试算「快车抢时效」换小车提速 + 无法避免时施加超时罚金并红色虚线高亮；
   - **编辑态实时红绿灯预警**：拖拽站点或收紧最晚送达时间，画布胶囊立刻变绿/黄/红并提示换快车可提前多少分钟；
   - **画布内 24h 昼夜跑车动画（求解后免点击自动开跑）**：按昼夜单波次独立过滤，严格 4 层防遮挡图层；长车身 **`大`**（30T 重卡）、紧凑 **`小`**（14T 中卡）、**`混`** 合车队与红底斜纹 **`外`** 应急外包车一眼可辨，内置「**8 中心 · 48 站点**」超大全国案例并配备语义级 LOD 缩放防拥挤渲染；求解完成立刻自动播放，无需手动点播放键。
6. **浏览器在线 + Python HiGHS 双引擎无缝切换**：
   - GitHub Pages 线上版内置零依赖浏览器求解引擎，打开秒用、一键求解与 CSV 导出；
   - 本地 `start_app.bat` 版自动接入 FastAPI + SciPy HiGHS 混合整数规划求解、全量 8 表 Excel 上传安检与 `Decimal` 8 项规则 0.00 元独立审计。
7. **大白话省钱归因与 CO₂ 减排估算**：每次求解自动对比同场景固定班次基准，拆解多站串点合载、大小车双向换型、快车抢时效与削减应急外包的贡献，并按 `2.68 kg CO₂/L` 核算少跑公里数、节油升数与 CO₂ 减排吨数。

---

## 界面预览（Screenshots）

### 1. 干净沉浸画布工作台（默认 1 中心 · 6 站点）
![沉浸画布工作台](docs/screenshots/studio_canvas.png)

### 2. 4 步聚光灯新手指引
![4 步新手指引](docs/screenshots/onboarding.png)

### 3. 自由加站点、手改精确距离与右侧轻量属性卡
![自建站点与距离编辑](docs/screenshots/stop_inspector.png)

### 4. 编辑态实时红绿灯预警与快车抢时效提示
![编辑态实时时效预警](docs/screenshots/sla_warning.png)

### 5. 白班 24h 动态跑车仿真：单波次过滤、车头派车数量徽标（×N）与实时车速
![白班动态跑车仿真](docs/screenshots/trucks_day.png)

### 6. 夜班晚高峰（85%路况）动态跑车仿真：实时降速与超时红线高亮
![夜班动态跑车仿真](docs/screenshots/trucks_night.png)

### 7. 超大全国枢纽网：8 中心 · 48 站点（多组蓝弧串点与 56 组车流自动播放）
![8中心48站超大全国枢纽网](docs/screenshots/mega_8hub_48stops.png)

### 8. 画布原地优化结果：合并线路、车头派车数量徽标（×N）与省钱改造单
![画布原地优化后对比](docs/screenshots/canvas_after.png)

### 9. 一键切换「优化前（固定班次）」红色爆仓痛点对比
![优化前固定班次对比](docs/screenshots/canvas_before.png)

### 10. 精简成本账单与减碳报告（每日走势 + 逐线对照表）
![精简成本账单页](docs/screenshots/bill_page.png)

### 11. 90 个压力测试月风控验证与 8 项规则独立审计
![90月压力测试与合规审计](docs/screenshots/audit.png)

---

## 本地运行（开启 Python HiGHS 科研级求解引擎）

### 方式 A：Windows 一键启动
双击根目录 `start_app.bat`，或在 PowerShell 中运行：

```powershell
./start_app.ps1
```

脚本会自动检查前端构建产物与 Python 依赖，启动后自动打开浏览器访问 `http://127.0.0.1:8080`（接口文档：`http://127.0.0.1:8080/docs`）。

### 方式 B：手动安装与启动

```bash
# 1. 安装后端依赖（Python 3.11+）
pip install -r backend/requirements.txt

# 2. 构建前端（Node.js 20+）
cd frontend
npm install
npm run build

# 3. 启动 FastAPI 全栈服务
cd ../backend
python -m uvicorn app:app --host 127.0.0.1 --port 8080
```

---

## 内置脱敏基准数据集 `SynLinehaul-30D`

| 指标 | 数值 | 说明 |
| :--- | :--- | :--- |
| 枢纽 / 线路数量 | `10` 个枢纽 / `100` 条干线 | `H01–H10` 抽象合成网络拓扑 |
| 排班周期 / 有效班次 | `30` 天 / `5,400` 班次 | 双波次（早班 / 晚班） |
| 总发运货量 / 自有车队 | `366,360` 笼 / `280` 辆车 | 含 6 日连续出勤强制休整约束 |
| 成本优先方案 30 天表现 | 少跑 `219,330 km` · 减排 `227.67 t CO₂` | 与同场景固定班次基准同场对照 |
| 独立结算审计 | `8` 项规则 `0.00` 元误差 | `Decimal` 精确复核 |

---

## 项目目录结构

```text
linehaul-scheduler-app/
├── .github/workflows/
│   └── deploy-pages.yml           # GitHub Pages 自动构建与发布工作流
├── backend/
│   ├── app.py                     # FastAPI 服务入口与自定义路网 REST/SSE 接口
│   ├── requirements.txt           # Python 依赖清单
│   ├── engine/                    # 独立自包含 MILP 求解器与 0.00 元审计引擎
│   ├── services/                  # 参数化/自建路网生成器、存储、模板 IO 与安检仪
│   └── storage/builtin_syn30d/    # 内置 100% 脱敏合成基准数据集
├── frontend/
│   ├── public/demo-data/          # GitHub Pages 静态演示数据包（脱敏压缩 JSON）
│   ├── src/
│   │   ├── api/client.ts          # 浏览器在线 / Python HiGHS 双引擎自动切换客户端
│   │   ├── engine/browserSolver.ts# 零依赖浏览器实时调度求解与自审计引擎
│   │   ├── components/
│   │   │   ├── NetworkStudioCanvas.tsx   # Figma 式沉浸自由画布工作台
│   │   │   ├── OnboardingGuide.tsx       # 4 步聚光灯新手指引
│   │   │   ├── TruckPhysicsBentoCard.tsx # 实时货车物理载重/容积双约束卡片
│   │   │   ├── HubFocusCanvas.tsx        # 单枢纽放射动态车流图
│   │   │   └── AppShell.tsx
│   │   ├── pages/                 # 三步页面（画布搭路网 / 调度与省钱 / 车队与审计）
│   │   └── types/api.ts
│   └── vite.config.ts
├── docs/screenshots/              # README 展示截图
├── scripts/export_static_demo.py  # 从内置脱敏数据集导出静态演示包
├── start_app.bat                  # Windows 一键启动入口
└── start_app.ps1                  # PowerShell 启动脚本
```

---

## 数据与开源说明

- 本项目内置数据集、示范城市站点与拓扑图均为 **100% 合成脱敏示例**，不包含任何真实企业名称、客户地址、网点编号或商业运单记录。
- 欢迎通过 Issue / Pull Request 交流干线调度算法与空间画布交互设计。
