# 把 Libbox.xcframework 放在这个目录（由 scripts/build-libbox.sh 生成，不入库）

XcodeGen 会从这里链接框架：

    Frameworks/Libbox.xcframework

如果该目录为空，`xcodegen generate` 之后编译会报找不到 Libbox 模块。
先执行：

    ./scripts/build-libbox.sh

再执行：

    xcodegen generate
