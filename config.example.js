/**
 * Mau cau hinh. Copy key vao config.js (file Chrome thuc su nap).
 * Khong commit key that.
 */
self.ECO_CONFIG = {
  claude: {
    baseUrl: 'https://api.anthropic.com',
    apiVersion: '2023-06-01',
    maxTokens: 900,
    models: {
      fast: 'claude-haiku-5-5', // câu hỏi chữ, rẻ
      smart: 'claude-sonnet-5-5' // có ảnh biển báo / cần suy luận sâu
    },
    keys: ['sk-ant-...', 'sk-ant-...']
  }
};
