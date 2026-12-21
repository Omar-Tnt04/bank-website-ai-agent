const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const env = require('./config/env');

const healthRoutes = require('./routes/health.routes');
const widgetRoutes = require('./routes/widget.routes');
const { notFoundHandler, errorHandler } = require('./middleware/error.middleware');

const app = express();

app.use(cors());
app.use(express.json());

// STEP_LOGS replaces HTTP access logs with compact [STEP] step lines.
app.use(morgan('dev', { skip: () => env.stepLogs }));

app.use('/health', healthRoutes);
app.use('/api/widget', widgetRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
