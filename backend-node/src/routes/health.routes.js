const express = require('express');

const router = express.Router();

router.get('/', (req, res) => {
  res.json({
    success: true,
    service: 'Website AI Agent Backend',
    status: 'running',
  });
});

module.exports = router;
