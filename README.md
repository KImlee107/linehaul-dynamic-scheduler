# 干线集装网络动态运力调度与决策系统 V1.0

**Dynamic Linehaul Container Network Fleet Scheduling & Decision System**

面向多枢纽快递干线集装网络的动态运力调度、双向混合车队优化、物理载重/容积双约束仿真与合规结算审计一体化决策软件。采用 **Apple Bento** 极简三步主线交互设计，内置 100% 脱敏合成基准数据集 `SynLinehaul-30D`（零外部真实企业数据依赖），开箱即可体验端到端运筹求解与碳减排核算。

---

## 核心亮点

1. **Apple Bento 极简三步工作流**：毛玻璃顶部三步分段导航（`1. 自由沙盘` → `2. 调度与省钱` → `3. 车队与审计`），浅色/深色主题一键切换，零登录壁垒，打开即用。
2. **物理载重 × 容积双约束与实时装载仿真**：自由设定大小车型名称、额定载重（吨）、车厢容积（笼）、单笼平均货重（kg）、巡航车速、卸货时长与百公里油耗；右侧实时货车物理仿真卡片动态判定 **「泡货 · 体积受限」** 或 **「重货 · 载重受限」**（`有效载笼上限 = min(容积笼数, floor(载重吨数 × 1000 / 单笼货重))`），并自动对齐求解器满载整除约束。
3. **大白话省钱归因与 CO₂ 减排估算**：每次求解自动同场运行配套固定班次基准对照，按**多站串点合载、大小车双向换型、削减应急外包**三大抓手直观拆解省钱来源；基于柴油排放因子（`2.68 kg CO₂/L`）实时核算少跑公里数、节油升数与 CO₂ 减排吨数。
4. **高鲁棒运筹求解器与 0.00 元独立审计**：采用非预期三阶段滚动决策、双向混合车型 MILP、D0 三层最大流精确追索（17.0× 加速）、因果漂移纠偏与峰后骤降护栏（90/90 压力测试月全通关），内置 8 项结算规则 `Decimal` 精确审计器。
5. **Excel / CSV 模板上传与网页直接改表重算**：提供全量 8 表 `.xlsx` 与轻量 `.csv` 模板下载与拖拽上传、逐行列数据安检仪（Pre-flight Validator）、全中文费率表在线编辑、异步求解与多 Sheet Excel 报表导出。

---

## 界面预览（Screenshots）

### 1. 自由沙盘与实时货车物理装载仿真
![自由沙盘与实时货车物理装载仿真](docs/screenshots/sandbox.png)

### 2. 4 格 Bento 核心指标（含 CO₂ 减排估算）与大白话省钱归因
![核心指标与省钱归因](docs/screenshots/schedule_kpi.png)

### 3. 单枢纽舒展放射路线图（动态车流与载重/笼数胶囊）与发车对照
![单枢纽清晰路线图与发车对照](docs/screenshots/schedule_map.png)

### 4. 90 个压力测试月风控验证与 8 项规则独立审计
![90月压力测试与合规审计](docs/screenshots/audit.png)

---

## 一键启动

### 方式 A：双击脚本（Windows）
双击项目根目录下的 `start_app.bat`，或在 PowerShell 中运行：

```powershell
./start_app.ps1
```

脚本会自动检查前端静态构建产物与 Python 依赖，启动本地服务并自动打开浏览器访问：
- Web 控制台：`http://127.0.0.1:8080`
- FastAPI 接口文档：`http://127.0.0.1:8080/docs`

### 方式 B：手动安装与启动

```bash
# 1. 安装后端依赖（Python 3.11+）
pip install -r backend/requirements.txt

# 2. 构建前端（Node.js 20+）
cd frontend
npm install
npm run build

# 3. 启动 FastAPI 全栈服务（托管静态页面与求解 API）
cd ../backend
python -m uvicorn app:app --host 127.0.0.1 --port 8080
```

---

## 内置脱敏基准数据集 `SynLinehaul-30D`

| 指标 | 数值 | 说明 |
| :--- | :--- | :--- |
| 枢纽 / 线路数量 | `10` 个枢纽 / `100` 条干线 | `H01–H10` 抽象合成网络拓扑 |
| 排班周期 / 有效班次 | `30` 天 / `5,400` 班次 | 双波次（早班 06:00 / 晚班 18:00） |
| 总发运货量 / 自有车队 | `366,360` 笼 / `280` 辆车 | 含 6 日连续出勤强制休整约束 |
| 成本优先方案 30 天表现 | 少跑 `219,330 km` · 减排 `227.67 t CO₂` | 与同场景固定班次基准同场对照 |
| 独立结算审计 | `8` 项规则 `0.00` 元误差 | `Decimal` 精确复核 |

> 除内置基准数据集与 10 套已审计基准方案外，用户可通过第 1 步「自由沙盘」任意调整 1–10 个枢纽、4–12 个站点/枢纽、5–30 天周期与 20 余项物理/运价/风控约束，实时生成新场景并求解。

---

## 项目目录结构

```text
linehaul-scheduler-app/
├── backend/
│   ├── app.py                     # FastAPI 服务入口与全部 REST/SSE 接口
│   ├── requirements.txt           # Python 依赖清单
│   ├── engine/                    # 独立自包含运筹求解与 0.00 元独立审计引擎
│   │   ├── solver.py
│   │   ├── auditor.py
│   │   ├── forecasting.py
│   │   └── core/                  # 联合 MILP、最大流精确追索、报表生成等核心模块
│   ├── services/
│   │   ├── scenario_generator.py  # 参数化路网生成器与物理载重/容积双约束核算
│   │   ├── scenario_store.py      # 方案存储、CO₂ 减排指标计算与基准自动配对
│   │   ├── template_io.py         # Excel/CSV 模板导入导出
│   │   └── validator.py           # 逐行列数据安检仪（Pre-flight Validator）
│   └── storage/
│       └── builtin_syn30d/        # 内置脱敏合成数据集与预计算基准方案
├── frontend/
│   ├── src/
│   │   ├── api/                   # REST/SSE 客户端封装
│   │   ├── components/            # AppShell、HubFocusCanvas、TruckPhysicsBentoCard 等
│   │   ├── pages/                 # 三步核心页面（自由沙盘 / 调度与省钱 / 车队与审计）
│   │   ├── types/                 # TypeScript 接口定义
│   │   ├── App.tsx
│   │   └── index.css              # Apple Bento 视觉系统与动态交互样式
│   ├── package.json
│   └── vite.config.ts
├── docs/screenshots/              # README 展示截图
├── start_app.bat                  # Windows 一键启动入口
├── start_app.ps1                  # PowerShell 环境检测与启动脚本
└── README.md
```

---

## 技术栈

- **后端**：Python 3.11+、FastAPI、Uvicorn、NumPy、SciPy（HiGHS MILP 求解器）、OpenPyXL
- **前端**：React 19、TypeScript、Vite、Tailwind CSS v4、Lucide Icons
- **设计系统**：Apple Bento（毛玻璃导航、圆角卡片层级、弹簧微交互、`prefers-reduced-motion` 无障碍适配）

---

## 数据与开源说明

- 本项目内置数据集与拓扑图均为 **100% 合成脱敏数据**，不包含任何真实企业名称、客户地址、网点编号或商业运单记录。
- 欢迎通过 Issue / Pull Request 交流干线调度算法与前端交互改进。
