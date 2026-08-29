# Ozon Cookie 同步扩展

## 本地安装

1. 启动 Ozon SJSQ 本地助手。
2. Chrome 打开 chrome://extensions/。
3. 开启右上角“开发者模式”。
4. 点击“加载已解压的扩展程序”。
5. 选择目录 browser-extension/ozon-cookie-sync。

## 使用方式

1. 每个 Ozon 主体使用独立的 Chrome 配置文件登录。
2. 打开 seller.ozon.ru，切换到目标店铺。
3. 点击扩展图标，再点击“同步到本地助手”。
4. 第一次需要在同一主体的每个店铺页面分别点击一次完成绑定。
5. 完成绑定后，在该主体任意已绑定店铺点击一次，会更新该主体下所有已绑定店铺的 Cookie。

扩展只读取 ozon.ru Cookie，并只发送到本机 127.0.0.1:17641。
