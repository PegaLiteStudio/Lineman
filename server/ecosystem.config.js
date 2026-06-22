module.exports = {
  apps: [
    {
      name: 'lineman-server',
      script: 'index.js',
      cwd: '/opt/lineman/server',
      env: {
        NODE_ENV: 'production',
      },
      error_file: '/var/log/lineman/error.log',
      out_file: '/var/log/lineman/out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      restart_delay: 3000,
      max_restarts: 10,
      watch: false,
    },
  ],
};
