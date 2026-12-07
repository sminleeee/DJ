import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // WASM 디코더는 번들하지 않고 Node가 직접 불러오게 한다
  serverExternalPackages: ["mpg123-decoder"],
};

export default nextConfig;
