module.exports = {
  apps: [
    {
      name: 'whatsapp-referral-bot',
      script: './src/index.js',
      restart_delay: 5000,
      max_restarts: 20,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
