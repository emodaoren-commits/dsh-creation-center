# 创作中心（恶魔刀） v1.12.2 · 安装、验证和恢复

开发者 / Developer：恶魔刀（Femo）

来源：https://github.com/emodaoren-commits/dsh-creation-center/releases/tag/v1.12.2。包文件 `dsh-creation-center-1.12.2.tgz`，内部包名 `@local/dsh-creation-center`，插件 ID `dsh-creation-center`。不要在公共 npm 搜索同名包代替附件。

1. 确定目标 DSH、版本和当前 profile。对照清单 `engines.dsh`，检查 Web 界面、工具、会话和凭据服务。插件在宿主进程运行且影响同一 profile 的会话，先了解权限再安装。
2. 下载同版附件。用 SHA-256 对照 SHA256SUMS.txt（Windows 可用 Get-FileHash）。同源校验仅检错，不等于作者签名。检查归档路径、来源、依赖和 package.json，遇到不符立即停止。
3. 用插件管理器列出组合包和加载状态。相同版本且来源一致的直接验收；同名异源、现有开发副本或降级不能直接覆盖。备份 profile 清单、锁文件、补丁、插件设置和当前启用状态到本机私有目录。
4. 手动入口：DSH 侧栏 → 插件 → 安装组合包；也可用宿主提供的 plugin_manager。将校验过的 TGZ 解压到稳定、独立的版本目录，选择内含 package.json 的 package 目录的绝对路径（仅限支持本地包的宿主）；不支持时停止并说明可选渠道。先预检再安装，使用宿主的包管理器；依赖构建或权限提示交给本人确认。不要把 npm install 当成激活。启用组合包，必要时重启 DSH。
5. 检查组合包已加载无 error，插件行和设置面板出现。在空白测试项目打开创作中心，切换媒体类型并检查选择列表，关闭后重新打开。若有已配置的模型，在测试项目选择后重开检查并还原；无凭据只报告界面验收范围。不下单、不填写虚假凭据。再次检查未重复注册。
6. 升级先备份并核实来源，再按宿主支持的替换步骤操作。卸载用插件管理器先禁用、再移除本次新增组合包。失败时只回退本次改动，按原清单和锁文件恢复依赖、原设置与启用状态；重启核对，保留旧产物和用户数据。遇并发变化先停止。

[官方插件管理器说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/plugin-manager/README.zh.md)
