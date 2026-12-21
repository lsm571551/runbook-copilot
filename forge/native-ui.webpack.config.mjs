/**
 * Manual webpack config for the UI Kit panel (`render: native`).
 *
 * Forge's own native-UI bundler produces the same thing: the panel entry is
 * bundled for the browser and wrapped in an `index.html` that loads it. We build
 * it here instead of inside `forge deploy` because that step emits source maps
 * and a minified @atlaskit tree, which needs more memory than the small build
 * machine running the deploy has.
 *
 * The manifest points at the output with `bundler: manual@2026`, so the CLI
 * packages `static/frontend/` as-is instead of bundling it again.
 *
 * Build: npm run build:uikit
 */
import path from 'node:path';
import { createRequire } from 'node:module';

import HtmlWebpackPlugin from 'html-webpack-plugin';

const require = createRequire(import.meta.url);
const appDirectory = path.resolve(import.meta.dirname, '..');
const outputDirectory = path.join(appDirectory, 'static', 'frontend');

const babelPlugins = [
  // Forge's native-UI bundler compiles JSX to React.createElement, not the
  // automatic runtime, because @forge/react components are plain React ones.
  [require.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'classic', pragma: 'React.createElement' }],
  require.resolve('@babel/plugin-transform-numeric-separator'),
  require.resolve('@babel/plugin-transform-class-static-block'),
  require.resolve('@babel/plugin-transform-class-properties'),
  require.resolve('@babel/plugin-transform-optional-chaining'),
];

export default {
  mode: 'production',
  devtool: false,
  target: 'web',
  entry: { main: path.join(appDirectory, 'src', 'frontend', 'index.jsx') },
  output: {
    filename: '[name].js',
    path: outputDirectory,
    publicPath: 'auto',
    clean: true,
  },
  // Unminified on purpose: the bundle is read by people reviewing the app, the
  // file is ~1 MB, and minification is what pushed the build over the memory
  // ceiling on small machines.
  optimization: { minimize: false },
  performance: { hints: false },
  node: { __dirname: true },
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.jpg', '.jpeg', '.png', '.gif', '.svg'],
  },
  module: {
    rules: [
      { test: /\.(jpe?g|png|gif|svg)$/i, type: 'asset/resource' },
      {
        test: /\.jsx?$/,
        exclude: /node_modules/,
        use: [{ loader: require.resolve('babel-loader'), options: { plugins: babelPlugins } }],
      },
    ],
  },
  plugins: [new HtmlWebpackPlugin({ filename: 'index.html', chunks: ['main'], inject: 'body' })],
};
