'use strict';
importScripts('solver.js');
self.onmessage = ({data}) => {
    try {
        const result = TSPSolver.solve(data, progress => self.postMessage({progress}));
        self.postMessage({result});
    } catch (error) {
        self.postMessage({error:error.message});
    }
};
