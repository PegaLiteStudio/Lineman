'use strict';

module.exports = {
  TUNNEL_SECRET: process.env.TUNNEL_SECRET || 'changeme',
  PORT: parseInt(process.env.PORT, 10) || 3001,
  BASE_DOMAIN: process.env.BASE_DOMAIN || 'dev.pegalite.com',
  CONTROL_HOST: process.env.CONTROL_HOST || 'tunnel.pegalite.com',
};
