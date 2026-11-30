# SkyTrace

本地静态页面。输入航班号和日期后，查看各数据通道的状态；若样本里有轨迹，则画在地图上，并写明它是否完整。

## 打开

在仓库根目录执行：

```bash
python3 -m http.server 8000
```

浏览器打开 <http://127.0.0.1:8000/>。

也可以直接打开 `index.html`。样本写在 `fixtures/embed.js` 里，因此不需要先用服务器读取本地文件。底图来自 OpenStreetMap，显示地图需要联网。

可查询的内置样本只有 `MF8617` 与 `2026-11-10`。该轨迹不完整。其他航班号或日期没有轨迹。

本页不调用付费接口，不配置密钥，也不访问 airplanes.live、OpenSky、ADSB.lol 或 FlightAware。
